import * as oidc from 'openid-client'
import type { SignInProvider, SignInProviderSettings } from '@testready/shared'
import type { Bindings } from './http'
import { configEncryptionSecret, importEncryptionKey, seal, unseal } from './secrets'

/**
 * The external OpenID Connect providers the site offers for signing in, such as Google or Microsoft, which the owner
 * manages under Site → Sign-in (`sign_in_providers`). An identity is linked to one account by claiming a one-time link,
 * from Settings or by registering, never by email. Only registration reads the email, and only a verified one: marked so
 * by the token's `email_verified`, or, when the token leaves that claim out, because the provider declares
 * `emailsVerified` (personal Microsoft accounts verify their sign-in address but send no such claim).
 */
const providerFields = 'id, name, issuer, client_id AS clientId, emails_verified AS emailsVerified, revision'
type ProviderRow = Omit<SignInProviderSettings, 'emailsVerified'> & { emailsVerified: number }
const settingsOf = ({ emailsVerified, ...row }: ProviderRow): SignInProviderSettings => ({ ...row, emailsVerified: emailsVerified === 1 })

/** The providers the site offers, as the owner manages them, without their secrets. */
export async function readSignInProviders(db: D1Database) {
  const { results } = await db.prepare(`SELECT ${providerFields} FROM sign_in_providers ORDER BY id`).all<ProviderRow>()
  return results.map(settingsOf)
}

/** The providers as every visitor sees them: their ids and names. */
export const offeredProviders = async (db: D1Database): Promise<SignInProvider[]> =>
  (await readSignInProviders(db)).map(({ id, name }) => ({ id, name }))

/** A provider's client secret is sealed to the provider and its issuer, so it opens for no other record. */
const secretContext = (id: string, issuer: string) => `sign-in-provider\n${id}\n${issuer}`

function encryptionKey(env: Bindings) {
  const secret = configEncryptionSecret(env)
  if (!secret) throw new Error('CONFIG_ENCRYPTION_KEY is not set, so sign-in providers cannot be used')
  return importEncryptionKey(secret)
}

/** Client secret `secret` of provider `id` at `issuer`, sealed for storage. */
export async function sealClientSecret(env: Bindings, id: string, issuer: string, secret: string) {
  return seal(await encryptionKey(env), secretContext(id, issuer), secret)
}

interface ProviderClient extends SignInProviderSettings { clientSecret: string }

/** Provider `id` with its opened client secret, for a sign-in; null when the site no longer offers it. */
export async function providerClient(env: Bindings, id: string): Promise<ProviderClient | null> {
  const row = await env.DB.prepare(`SELECT ${providerFields}, client_secret AS sealed FROM sign_in_providers WHERE id = ?`)
    .bind(id).first<ProviderRow & { sealed: string }>()
  if (!row) return null
  const { sealed, ...settings } = row
  return { ...settingsOf(settings), clientSecret: await unseal(await encryptionKey(env), secretContext(row.id, row.issuer), sealed) }
}

/** Whether `issuer` publishes OpenID Connect metadata naming itself, as saving a provider for client `clientId` checks. */
export function discoverable(issuer: string, clientId: string) {
  return oidc.discovery(new URL(issuer), clientId).then(() => true, () => false)
}

const configurations = new Map<string, oidc.Configuration>()

/**
 * The provider's discovered configuration, kept per provider revision once discovery succeeded, so its metadata and
 * signing keys are fetched once per Worker instance rather than on every sign-in. Only a finished discovery is kept: a
 * Worker must not await one request's pending I/O from another.
 */
async function configuration(provider: ProviderClient) {
  const key = `${provider.id}:${provider.revision}`
  const known = configurations.get(key)
  if (known) return known
  const discovered = await oidc.discovery(new URL(provider.issuer), provider.clientId, provider.clientSecret,
    oidc.ClientSecretPost(provider.clientSecret), { execute: [oidc.enableNonRepudiationChecks] })
  configurations.set(key, discovered)
  return discovered
}

/** Every provider sign-in returns to this one address, which each provider's client registers as its redirect URI. */
export const providerCallbackPath = '/api/v1/auth/provider/callback'

/** Starts the authorization code flow with S256 PKCE: the provider's URL and the one-use values the callback checks. */
export async function beginProviderSignIn(env: Bindings, provider: ProviderClient) {
  const state = oidc.randomState()
  const nonce = oidc.randomNonce()
  const verifier = oidc.randomPKCECodeVerifier()
  const [config, codeChallenge] = await Promise.all([configuration(provider), oidc.calculatePKCECodeChallenge(verifier)])
  const url = oidc.buildAuthorizationUrl(config, {
    redirect_uri: new URL(providerCallbackPath, env.APP_ORIGIN).href,
    response_type: 'code',
    scope: 'openid email profile',
    state,
    nonce,
    code_challenge: codeChallenge,
    code_challenge_method: 'S256',
  })
  return { state, nonce, verifier, url: url.href }
}

/**
 * The email of ID token `claims` when the provider verified it: the token marks it verified, or leaves `email_verified`
 * out and the provider declares that it verifies every email it releases (`emailsVerified`).
 */
export function verifiedEmail(claims: Readonly<Record<string, unknown>>, emailsVerified: boolean) {
  const verified = claims.email_verified === true || (claims.email_verified === undefined && emailsVerified)
  return verified && typeof claims.email === 'string' ? claims.email : null
}

/**
 * Completes the flow from the callback's query `search`: exchanges the code and validates the ID token's signature,
 * issuer, audience, lifetime, nonce and subject. The identity; the email the provider reports, which is only shown; the
 * email when the provider verified it, which registration reads; and the person's name, which a new account takes.
 */
export async function completeProviderSignIn(env: Bindings, provider: ProviderClient, search: string,
  challenge: { state: string; nonce: string; verifier: string }) {
  const callback = new URL(providerCallbackPath, env.APP_ORIGIN)
  callback.search = search
  const tokens = await oidc.authorizationCodeGrant(await configuration(provider), callback, {
    expectedState: challenge.state, expectedNonce: challenge.nonce, pkceCodeVerifier: challenge.verifier, idTokenExpected: true,
  })
  const claims = tokens.claims()
  if (!claims?.sub) throw new Error('The ID token has no subject')
  return {
    issuer: claims.iss, subject: claims.sub,
    email: typeof claims.email === 'string' ? claims.email : null,
    verifiedEmail: verifiedEmail(claims, provider.emailsVerified),
    name: typeof claims.name === 'string' ? claims.name : null,
  }
}
