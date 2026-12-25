import {
  generateAuthenticationOptions, generateRegistrationOptions, verifyAuthenticationResponse, verifyRegistrationResponse,
  type AuthenticationResponseJSON, type RegistrationResponseJSON, type WebAuthnCredential,
} from '@simplewebauthn/server'
import { isoUint8Array } from '@simplewebauthn/server/helpers'
import { newId, passkeyLimits, secondMs, sessionLimits } from '@testready/shared'
import { getCookie, setCookie } from 'hono/cookie'
import { z } from 'zod'
import { digest, fromBase64, randomToken, toBase64 } from '../../platform/crypto/digest'
import type { RequestContext } from '../../platform/web/http'
import { trimmedField } from '../../platform/web/request'

/**
 * WebAuthn for TestReady's own sign-in, through SimpleWebAuthn. The relying party is the site: its ID is the host of
 * `APP_ORIGIN` and every ceremony must come from that origin, so passkeys belong to the site's domain.
 */
const relyingParty = (c: RequestContext) => ({ rpID: new URL(c.env.APP_ORIGIN).hostname, origin: c.env.APP_ORIGIN })

const base64url = z.string().min(1).max(passkeyLimits.encodedChars).regex(/^[A-Za-z0-9_-]+$/)
const credentialFields = {
  id: base64url,
  rawId: base64url,
  type: z.literal('public-key'),
  authenticatorAttachment: z.enum(['platform', 'cross-platform']).optional(),
  clientExtensionResults: z.record(z.string(), z.unknown()),
}

/** A new passkey as `@simplewebauthn/browser` reports it. */
export const registrationCredential = z.strictObject({
  ...credentialFields,
  response: z.strictObject({
    clientDataJSON: base64url,
    attestationObject: base64url,
    authenticatorData: base64url.optional(),
    transports: z.array(z.string().max(passkeyLimits.transportChars)).max(passkeyLimits.transports).optional(),
    publicKeyAlgorithm: z.number().int().optional(),
    publicKey: base64url.optional(),
  }),
}) satisfies z.ZodType<RegistrationResponseJSON>

/** A passkey's signature over a sign-in challenge, as `@simplewebauthn/browser` reports it. */
export const authenticationCredential = z.strictObject({
  ...credentialFields,
  response: z.strictObject({
    clientDataJSON: base64url,
    authenticatorData: base64url,
    signature: base64url,
    userHandle: base64url.optional(),
  }),
}) satisfies z.ZodType<AuthenticationResponseJSON>

/** The label a person gives a passkey. */
export const passkeyName = trimmedField(passkeyLimits.name)

/** Binds a passkey ceremony to the browser that started it; one ceremony per browser at a time. */
const LOGIN_COOKIE = '__Host-testready_login'
const cookieOptions = { secure: true, httpOnly: true, sameSite: 'Strict', path: '/', maxAge: sessionLimits.ceremonyMs / secondMs } as const

/**
 * Starts a ceremony in this browser: stores the options' challenge under a new sign-in cookie, replacing any ceremony the
 * browser had started, for registering a passkey of account `accountId`, or, when it is null, for signing in or for a new
 * account. A signature says whether it registers a passkey or signs in, so neither passes for the other.
 */
async function begin(c: RequestContext, challenge: string, accountId: string | null) {
  const browser = getCookie(c, LOGIN_COOKIE) ?? randomToken()
  await c.env.DB.prepare(`INSERT OR REPLACE INTO login_challenges (browser_digest, challenge, account_id, expires_at) VALUES (?, ?, ?, ?)`)
    .bind(await digest(browser), challenge, accountId, Date.now() + sessionLimits.ceremonyMs).run()
  setCookie(c, LOGIN_COOKIE, browser, cookieOptions)
}

/** Ends this browser's ceremony for `accountId` (null for a sign-in or a new account): its challenge once, or null when it has none in time. */
async function consume(c: RequestContext, accountId: string | null) {
  const browser = getCookie(c, LOGIN_COOKIE)
  setCookie(c, LOGIN_COOKIE, '', { ...cookieOptions, maxAge: 0 })
  if (!browser) return null
  return c.env.DB.prepare(`DELETE FROM login_challenges WHERE browser_digest = ? AND account_id IS ? AND expires_at > ? RETURNING challenge`)
    .bind(await digest(browser), accountId, Date.now()).first<string>('challenge')
}

/** Options to sign in with any passkey of this site, which the browser lets the person choose. */
export async function signInOptions(c: RequestContext) {
  const options = await generateAuthenticationOptions({ rpID: relyingParty(c).rpID, userVerification: 'required' })
  await begin(c, options.challenge, null)
  return options
}

interface RegisteringAccount {
  /** Null for an account the passkey will create. */
  id: string | null
  name: string
  email: string | null
  webauthnUserId: string
}

/**
 * Options to register a new discoverable passkey for `account`, excluding the credentials it already has so an
 * authenticator does not register twice.
 */
export async function registrationOptions(c: RequestContext, account: RegisteringAccount) {
  const { results: existing } = await c.env.DB.prepare('SELECT credential_id AS id, transports FROM passkeys WHERE account_id = ?')
    .bind(account.id).all<{ id: string; transports: string }>()
  const options = await generateRegistrationOptions({
    rpName: 'TestReady',
    rpID: relyingParty(c).rpID,
    userID: isoUint8Array.fromHex(account.webauthnUserId),
    userName: account.email ?? account.name,
    userDisplayName: account.name,
    attestationType: 'none',
    excludeCredentials: existing.map(({ id, transports }) => ({ id, transports: JSON.parse(transports) })),
    authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
  })
  await begin(c, options.challenge, account.id)
  return options
}

/**
 * Verifies a new passkey against this browser's registration challenge for account `accountId` (null for a new account), or
 * null when it does not verify. `store` is the statement that stores it under `id` for account `account` while the account
 * has room for another passkey, no account holds the credential yet, and `condition` (SQL over `args`, from ?1) holds; it
 * returns a row when it did.
 */
export async function verifiedPasskey(c: RequestContext, accountId: string | null, credential: RegistrationResponseJSON, name: string) {
  const challenge = await consume(c, accountId)
  if (!challenge) return null
  const verification = await verifyRegistrationResponse({
    response: credential, expectedChallenge: challenge, expectedOrigin: relyingParty(c).origin, expectedRPID: relyingParty(c).rpID,
    requireUserVerification: true,
  }).catch(() => null)
  if (!verification?.verified) return null
  const { credential: verified, credentialBackedUp } = verification.registrationInfo
  const id = newId()
  return {
    id,
    credentialId: verified.id,
    store(account: string, condition: string, args: readonly unknown[]) {
      const at = (index: number) => `?${args.length + index}`
      return c.env.DB.prepare(`INSERT INTO passkeys (id, account_id, credential_id, public_key, counter, transports, backed_up, name, created_at)
        SELECT ${[1, 2, 3, 4, 5, 6, 7, 8, 9].map(at).join(', ')} WHERE (SELECT COUNT(*) FROM passkeys WHERE account_id = ${at(2)}) < ${at(10)}
          AND NOT EXISTS (SELECT 1 FROM passkeys WHERE credential_id = ${at(3)}) AND ${condition} RETURNING id`)
        .bind(...args, id, account, verified.id, toBase64(verified.publicKey, 'base64url'), verified.counter, JSON.stringify(verified.transports ?? []),
          Number(credentialBackedUp), name, Date.now(), passkeyLimits.perAccount)
    },
  }
}

interface StoredPasskey {
  accountId: string
  credentialId: string
  publicKey: string
  counter: number
  transports: string
}

/**
 * Verifies a sign-in against this browser's challenge and the stored passkey it names; the passkey's account and the
 * counter to store, or null when it does not verify. The account may since have been suspended: the session write checks.
 */
export async function verifiedSignIn(c: RequestContext, credential: AuthenticationResponseJSON) {
  const challenge = await consume(c, null)
  if (!challenge) return null
  const stored = await c.env.DB.prepare(`SELECT account_id AS accountId, credential_id AS credentialId, public_key AS publicKey, counter, transports
    FROM passkeys WHERE credential_id = ?`).bind(credential.id).first<StoredPasskey>()
  if (!stored) return null
  const passkey: WebAuthnCredential = {
    id: stored.credentialId, publicKey: fromBase64(stored.publicKey, 'base64url'), counter: stored.counter, transports: JSON.parse(stored.transports),
  }
  const verification = await verifyAuthenticationResponse({
    response: credential, expectedChallenge: challenge, expectedOrigin: relyingParty(c).origin, expectedRPID: relyingParty(c).rpID,
    credential: passkey, requireUserVerification: true,
  }).catch(() => null)
  if (!verification?.verified) return null
  return { ...stored, newCounter: verification.authenticationInfo.newCounter, backedUp: verification.authenticationInfo.credentialBackedUp }
}
