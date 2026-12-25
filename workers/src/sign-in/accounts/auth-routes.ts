import { Hono } from 'hono'
import { getCookie, setCookie } from 'hono/cookie'
import { newId, passkeyLimits, type AccountSession, type PublicOrganization } from '@testready/shared'
import { z } from 'zod'
import { platformAudit } from '../../access/audit'
import { platformRoute } from '../../access/routes'
import { sessionStatement, signedInAccount } from '../../access/accounts/sessions'
import { apiRoute, authEndpoints } from '../../platform/web/auth-endpoints'
import { digest, randomToken } from '../../platform/crypto/digest'
import { fail, type App, type RequestContext } from '../../platform/web/http'
import { IdentityRepository, SESSION_COOKIE, sessionCookie, sessionDigest, startSession } from '../../platform/web/identity'
import { parsed } from '../../platform/web/request'
import { claimableLink, invitedHandle, joinStatements, linkOfToken, linkPreview, linkTokenField, recoveryOpen, type InvitationLink, type RecoveryLink } from '../links/links'
import { newAccountStatement } from '../links/new-account'
import { publicOrganization } from '../links/organization-door'
import { authenticationCredential, passkeyName, registrationCredential, registrationOptions, signInOptions, verifiedPasskey, verifiedSignIn } from './passkeys'
import { signInProvidersRead } from '../providers/sign-in-providers'
import { readAlone } from '../../platform/storage/reads'

const bodies = {
  signIn: z.strictObject({ credential: authenticationCredential }),
  link: z.strictObject({ token: linkTokenField }),
  claim: z.strictObject({ token: linkTokenField, name: passkeyName, credential: registrationCredential }),
}

/** Hands the browser the session its sign-in started: 204 with the new session cookie. */
async function signedIn(c: RequestContext, token: string) {
  await startSession(c, token)
  return c.body(null, 204)
}

/** A passkey that does not sign in is a refused request, not a missing session (401), so every reason answers alike. */
const signInFailed = (c: RequestContext) => fail(c, 'sign_in_failed', 400)
const linkInvalid = (c: RequestContext) => fail(c, 'link_invalid', 404)
const passkeyFailed = (c: RequestContext) => fail(c, 'passkey_failed', 400)
const passkeyLimit = (c: RequestContext) => fail(c, 'passkey_limit', 409)

/** Signing in with passkeys, the one-time links that admit people, signing out, and who is signed in. */
export const authRoutes = new Hono<App>()
const route = platformRoute(authRoutes)

route('POST', apiRoute(authEndpoints.passkeyOptions), 'public', async c => c.json(await signInOptions(c)))

route('POST', apiRoute(authEndpoints.passkey), 'public', async c => {
  const { credential } = await parsed(c, bodies.signIn)
  const passkey = await verifiedSignIn(c, credential)
  if (!passkey) return signInFailed(c)
  const token = randomToken()
  const { DB } = c.env
  // The challenge, used once, already keeps a signature from signing in twice; the counter only ever moves forward.
  const [, issued] = await DB.batch([
    DB.prepare('UPDATE passkeys SET counter = MAX(counter, ?), backed_up = ?, last_used_at = ? WHERE credential_id = ?')
      .bind(passkey.newCounter, Number(passkey.backedUp), Date.now(), passkey.credentialId),
    await sessionStatement(DB, token, '?1', [passkey.accountId], 'changes() = 1'),
  ])
  return issued!.results.length ? signedIn(c, token) : signInFailed(c)
})

/** Whom a link is for, and the options to create the passkey that claims it; the link stays unused. */
route('POST', apiRoute(authEndpoints.link), 'public', async c => {
  const { token } = await parsed(c, bodies.link)
  const link = await linkOfToken(c.env.DB, token)
  if (!link) return linkInvalid(c)
  const options = await registrationOptions(c, link.purpose === 'invitation'
    ? { id: null, name: link.name, email: link.email, webauthnUserId: await invitedHandle(link.tokenDigest) }
    : { id: link.accountId, name: link.name, email: null, webauthnUserId: link.webauthnUserId })
  return c.json({ link: linkPreview(link), options })
})

/**
 * Claims a link with a new passkey. An invitation creates the person's account and attaches it to their membership; a
 * recovery link adds the passkey to the account. Each happens whole in one batch, or not at all.
 */
route('POST', apiRoute(authEndpoints.linkClaim), 'public', async c => {
  const { token, name, credential } = await parsed(c, bodies.claim)
  const link = await linkOfToken(c.env.DB, token)
  if (!link) return linkInvalid(c)
  return link.purpose === 'invitation' ? joinWithPasskey(c, link, credential, name) : recoverWithPasskey(c, link, credential, name)
})

type Credential = z.infer<typeof registrationCredential>

async function joinWithPasskey(c: RequestContext, link: InvitationLink, credential: Credential, name: string) {
  const passkey = await verifiedPasskey(c, null, credential, name)
  if (!passkey) return passkeyFailed(c)
  const { DB } = c.env
  const [account, token] = [newId(), randomToken()]
  const created = 'EXISTS (SELECT 1 FROM accounts WHERE id = ?1)'
  const results = await DB.batch([
    newAccountStatement(DB, { id: account, name: link.name, handle: await invitedHandle(link.tokenDigest) }, link,
      { sql: 'NOT EXISTS (SELECT 1 FROM passkeys WHERE credential_id = ?1)', args: [passkey.credentialId] }),
    passkey.store(account, created, [account]),
    ...joinStatements(DB, link, account, await digest(token)),
    platformAudit(DB, account, { action: 'account.passkey_added', target: account, detail: { name } }, { sql: created, args: [account] }),
    await sessionStatement(DB, token, '?1', [account]),
  ])
  if (results.at(-1)!.results.length) return signedIn(c, token)
  // Another claim used the link first, or an account already holds the credential.
  return await claimableLink(DB, link.tokenDigest) ? passkeyFailed(c) : linkInvalid(c)
}

async function recoverWithPasskey(c: RequestContext, link: RecoveryLink, credential: Credential, name: string) {
  if (link.passkeys >= passkeyLimits.perAccount) return passkeyLimit(c)
  const passkey = await verifiedPasskey(c, link.accountId, credential, name)
  if (!passkey) return passkeyFailed(c)
  const { DB } = c.env
  const token = randomToken()
  const stored = { sql: 'EXISTS (SELECT 1 FROM passkeys WHERE id = ?1)', args: [passkey.id] }
  const results = await DB.batch([
    passkey.store(link.accountId, recoveryOpen('?1', '?2', '?3'), [link.tokenDigest, link.accountId, Date.now()]),
    DB.prepare(`DELETE FROM recovery_links WHERE token_digest = ?2 AND ${stored.sql}`).bind(passkey.id, link.tokenDigest),
    platformAudit(DB, link.accountId, { action: 'account.passkey_added', target: link.accountId, detail: { name } }, stored),
    platformAudit(DB, link.accountId, { action: 'account.recovered', target: link.accountId }, stored),
    await sessionStatement(DB, token, '?1', [link.accountId, passkey.id], 'EXISTS (SELECT 1 FROM passkeys WHERE id = ?2)'),
  ])
  if (results.at(-1)!.results.length) return signedIn(c, token)
  // Another claim used the link first, or registered the same credential, or filled the account's passkeys.
  const current = await claimableLink(DB, link.tokenDigest)
  if (current?.purpose !== 'recovery') return linkInvalid(c)
  return current.passkeys >= passkeyLimits.perAccount ? passkeyLimit(c) : passkeyFailed(c)
}

/** The person signed in to this browser, the organizations they belong to, and how anyone may sign in. */
route('GET', apiRoute(authEndpoints.session), 'public', async c => {
  const { DB } = c.env
  const session = await sessionDigest(c)
  const [account, providers, { results }] = await Promise.all([
    signedInAccount(DB, session), readAlone(signInProvidersRead(DB)),
    DB.prepare(`SELECT organization.id, organization.slug, organization.name, member.status FROM memberships member
      JOIN organizations organization ON organization.id = member.organization_id
      JOIN sessions live ON live.token_digest = ?1 AND live.account_id = member.account_id ORDER BY organization.name, organization.id`)
      .bind(session).all<{ id: string; slug: string; name: string; status: 'active' | 'suspended' }>(),
  ])
  return c.json({
    account,
    memberships: account ? results.map(({ status, ...organization }) => ({ organization, status })) : [],
    providers: providers.map(({ id, name }) => ({ id, name })),
  } satisfies AccountSession)
})

route('GET', `${apiRoute(authEndpoints.organizations)}/:slug`, 'public', async c => {
  const organization = await publicOrganization(c.env.DB, c.req.param('slug')!)
  return organization ? c.json(organization satisfies PublicOrganization) : fail(c, 'not_found', 404)
})

route('POST', apiRoute(authEndpoints.logout), 'public', async c => {
  const token = getCookie(c, SESSION_COOKIE)
  if (token) await new IdentityRepository(c.env.DB).revoke(token)
  setCookie(c, SESSION_COOKIE, '', { ...sessionCookie, maxAge: 0 })
  return c.body(null, 204)
})
