import { Hono } from 'hono'
import { getCookie, setCookie } from 'hono/cookie'
import { passkeyLimits, type HostedSession, type TutorModel } from '@testready/shared'
import { z } from 'zod'
import { claimableLink, linkAdmits, linkTokenField } from './account-links'
import { auditStatement } from './audit'
import { hostedRoute, sessionAccount } from './authorization'
import { digest, randomToken } from './digest'
import type { App, RequestContext } from './http'
import { IdentityRepository, SESSION_COOKIE, sessionCookie, startSession } from './identity'
import { authenticationCredential, passkeyName, registrationCredential, registrationOptions, signInOptions, verifiedPasskey, verifiedSignIn } from './passkeys'
import { parsed } from './request'
import { readSiteLanguages } from './site-languages'
import { offeredProviders } from './sign-in-providers'
import { readSiteSignIn } from './site-sign-in'

/** The model an account's AI help runs on, or null when it has none; the AI layer provides it (`ai/learner-model.ts`). */
export type TutorModelOf = (c: RequestContext, userId: string) => Promise<TutorModel | null>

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
const signInFailed = (c: RequestContext) => c.json({ error: 'sign_in_failed' }, 400)
const linkInvalid = (c: RequestContext) => c.json({ error: 'link_invalid' }, 404)
const passkeyFailed = (c: RequestContext) => c.json({ error: 'passkey_failed' }, 400)
const passkeyLimit = (c: RequestContext) => c.json({ error: 'passkey_limit' }, 409)

/**
 * Sign-in with passkeys, the one-time links that admit people to their accounts, sign-out and the session, which reports
 * the account's tutor model as `tutorModelOf` resolves it.
 */
export function authRoutes(tutorModelOf: TutorModelOf) {
  const routes = new Hono<App>()
  const route = hostedRoute(routes)

  route('POST', '/passkey/options', 'public', async c => c.json(await signInOptions(c)))

  route('POST', '/passkey', 'public', async c => {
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
  route('POST', '/link', 'public', async c => {
    const { token } = await parsed(c, bodies.link)
    const link = await claimableLink(c.env.DB, await digest(token))
    if (!link) return linkInvalid(c)
    const options = await registrationOptions(c, { id: link.userId, name: link.name, email: link.email, webauthnUserId: link.webauthnUserId })
    return c.json({ link: { name: link.name, purpose: link.purpose }, options })
  })

  /**
   * Claims a link with a new passkey, in one batch: stores the passkey while the link is still claimable, uses the link,
   * activates an invited account, starts the browser's session and records that the account joined or recovered access.
   */
  route('POST', '/link/claim', 'public', async c => {
    const { token, name, credential } = await parsed(c, bodies.claim)
    const { DB } = c.env
    const link = await claimableLink(DB, await digest(token))
    if (!link) return linkInvalid(c)
    if (link.passkeys >= passkeyLimits.perAccount) return passkeyLimit(c)
    const passkey = await verifiedPasskey(c, link.userId, credential, name)
    if (!passkey) return passkeyFailed(c)
    const sessionToken = randomToken()
    const stored = 'EXISTS (SELECT 1 FROM passkeys WHERE id = ?)'
    const [claimed] = await DB.batch([
      passkey.store(linkAdmits('?', '?', '?'), [link.tokenDigest, link.userId, Date.now()]),
      DB.prepare(`DELETE FROM account_links WHERE token_digest = ? AND ${stored}`).bind(link.tokenDigest, passkey.id),
      DB.prepare(`UPDATE users SET status = 'active' WHERE id = ? AND status = 'invited' AND ${stored}`).bind(link.userId, passkey.id),
      await new IdentityRepository(DB).sessionStatement(sessionToken, '?', [link.userId, passkey.id], stored),
      auditStatement(DB, {
        actor: link.userId, session: await digest(sessionToken), target: link.userId,
        action: link.purpose === 'invitation' ? 'account.joined' : 'account.recovered',
      }, { sql: stored, args: [passkey.id] }),
    ])
    if (claimed!.meta.changes === 1) return signedIn(c, sessionToken)
    // Another claim used the link first, or registered the same credential, or filled the account's passkeys.
    const current = await claimableLink(DB, link.tokenDigest)
    if (!current) return linkInvalid(c)
    return current.passkeys >= passkeyLimits.perAccount ? passkeyLimit(c) : passkeyFailed(c)
  })

  /** The caller's account, if signed in, and the site settings every visitor needs, such as the languages. */
  route('GET', '/session', 'public', async c => {
    const [actor, { enabled, defaultLocale, contentLocale }, { registration, allowedDomains }, providers] =
      await Promise.all([sessionAccount(c), readSiteLanguages(c.env.DB), readSiteSignIn(c.env.DB), offeredProviders(c.env.DB)])
    // Only a browser's own session is shown; an agent's session and its access stay inside the Worker.
    const account = actor && !actor.agentAccess ? (({ agentAccess: _access, ...rest }) => rest)(actor) : null
    return c.json({
      account: account && { ...account, tutorModel: await tutorModelOf(c, account.id) },
      site: { languages: { enabled, defaultLocale, contentLocale }, signIn: { registration, allowedDomains, providers } },
    } satisfies HostedSession)
  })

  route('POST', '/logout', 'public', async c => {
    const token = getCookie(c, SESSION_COOKIE)
    if (token) await new IdentityRepository(c.env.DB).revoke(token)
    setCookie(c, SESSION_COOKIE, '', { ...sessionCookie, maxAge: 0 })
    return c.body(null, 204)
  })

  return routes
}
