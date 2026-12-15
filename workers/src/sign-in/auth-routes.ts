import { Hono } from 'hono'
import { getCookie, setCookie } from 'hono/cookie'
import { passkeyLimits, type HostedSession } from '@testready/shared'
import { z } from 'zod'
import { offeredCapabilitiesRead } from '../ai/capabilities'
import { tutorModelRead } from '../ai/learner-model'
import { claimableLink, claimLinkStatements, linkAdmits, linkOfToken, linkTokenField } from './account-links'
import { apiRoute, authEndpoints } from '../platform/auth-endpoints'
import { hostedRoute } from '../platform/authorization'
import { digest, randomToken } from '../platform/digest'
import { fail, type App, type RequestContext } from '../platform/http'
import { agentSession, IdentityRepository, SESSION_COOKIE, sessionCookie, sessionToken, startSession } from '../platform/identity'
import { readBatch } from '../platform/reads'
import { quotasRead, siteLimitsRead } from '../platform/quotas'
import { authenticationCredential, passkeyName, registrationCredential, registrationOptions, signInOptions, verifiedPasskey, verifiedSignIn } from './passkeys'
import { parsed } from '../platform/request'
import { siteLanguagesRead } from '../platform/site-languages'
import { traceRetentionRead } from '../platform/trace-retention'
import { signInProvidersRead } from './sign-in-providers'
import { siteSignInRead } from './site-sign-in'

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

/** Sign-in with passkeys, the one-time links that admit people to their accounts, sign-out and the session. */
export const authRoutes = new Hono<App>()
const route = hostedRoute(authRoutes)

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
    await new IdentityRepository(DB).sessionStatement(token, '?', [passkey.userId], 'changes() = 1'),
  ])
  return issued!.meta.changes === 1 ? signedIn(c, token) : signInFailed(c)
})

/** Whom a link is for, and the options to register the passkey that claims it; the link stays unused. */
route('POST', apiRoute(authEndpoints.link), 'public', async c => {
  const { token } = await parsed(c, bodies.link)
  const link = await linkOfToken(c.env.DB, token)
  if (!link) return linkInvalid(c)
  const options = await registrationOptions(c, { id: link.userId, name: link.name, email: link.email, webauthnUserId: link.webauthnUserId })
  return c.json({ link: { name: link.name, purpose: link.purpose }, options })
})

/**
 * Claims a link with a new passkey, in one batch: stores the passkey while the link is still claimable, then claims the
 * link (`claimLinkStatements`).
 */
route('POST', apiRoute(authEndpoints.linkClaim), 'public', async c => {
  const { token, name, credential } = await parsed(c, bodies.claim)
  const { DB } = c.env
  const link = await linkOfToken(DB, token)
  if (!link) return linkInvalid(c)
  if (link.passkeys >= passkeyLimits.perAccount) return passkeyLimit(c)
  const passkey = await verifiedPasskey(c, link.userId, credential, name)
  if (!passkey) return passkeyFailed(c)
  const sessionToken = randomToken()
  const [claimed] = await DB.batch([
    passkey.store(linkAdmits('?', '?', '?'), [link.tokenDigest, link.userId, Date.now()]),
    ...await claimLinkStatements(DB, link, sessionToken, { sql: 'EXISTS (SELECT 1 FROM passkeys WHERE id = ?)', args: [passkey.id] },
      { action: 'account.passkey_added', detail: { name } }),
  ])
  if (claimed!.meta.changes === 1) return signedIn(c, sessionToken)
  // Another claim used the link first, or registered the same credential, or filled the account's passkeys.
  const current = await claimableLink(DB, link.tokenDigest)
  if (!current) return linkInvalid(c)
  return current.passkeys >= passkeyLimits.perAccount ? passkeyLimit(c) : passkeyFailed(c)
})

/**
 * The caller's account, if signed in, with the model its AI help runs on and its quotas, and the site settings every
 * visitor needs, such as the languages and the upload limit: read in one batch.
 */
route('GET', apiRoute(authEndpoints.session), 'public', async c => {
  const { DB } = c.env
  const tokenDigest = await digest(sessionToken(c))
  const sessionAccount = '(SELECT user_id FROM sessions WHERE token_digest = ?)'
  const [actor, { enabled, defaultLocale, contentLocale }, { registration, allowedDomains }, providers, retention, tutorModel, capabilities, limits, quotas] = await readBatch(DB, [
    new IdentityRepository(DB).actorRead(tokenDigest, agentSession(c)), siteLanguagesRead(DB), siteSignInRead(DB), signInProvidersRead(DB),
    traceRetentionRead(DB), tutorModelRead(c.env, sessionAccount, [tokenDigest]), offeredCapabilitiesRead(c.env), siteLimitsRead(DB),
    quotasRead(DB, sessionAccount, [tokenDigest]),
  ])
  // Only a browser's own session is shown; an agent's session and its access stay inside the Worker.
  const account = actor && !actor.agentAccess ? (({ agentAccess: _access, ...rest }) => rest)(actor) : null
  return c.json({
    account: account && { ...account, tutorModel, quotas },
    site: {
      languages: { enabled, defaultLocale, contentLocale },
      signIn: { registration, allowedDomains, providers: providers.map(({ id, name }) => ({ id, name })) },
      ai: { capabilities, traceRetentionDays: retention.days },
      limits: { uploadBytes: limits.limits.uploadBytes },
    },
  } satisfies HostedSession)
})

route('POST', apiRoute(authEndpoints.logout), 'public', async c => {
  const token = getCookie(c, SESSION_COOKIE)
  if (token) await new IdentityRepository(c.env.DB).revoke(token)
  setCookie(c, SESSION_COOKIE, '', { ...sessionCookie, maxAge: 0 })
  return c.body(null, 204)
})
