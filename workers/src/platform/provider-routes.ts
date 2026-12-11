import { Hono } from 'hono'
import { getCookie, setCookie } from 'hono/cookie'
import { newId, peopleLimits, providerSignInLimits, type ProviderSignInPurpose, type ProviderSignInResult, type ProviderSignInStart } from '@testready/shared'
import { z } from 'zod'
import { browserAccount } from './access-sql'
import { claimableLink, linkAdmits, linkTokenField } from './account-links'
import { auditStatement } from './audit'
import { hostedRoute, sessionAccount } from './authorization'
import { digest, randomToken } from './digest'
import type { App, RequestContext } from './http'
import { IdentityRepository, LOGIN_TTL, sessionDigest, startSession } from './identity'
import { idField, notFound, parsed } from './request'
import { beginProviderSignIn, completeProviderSignIn, providerClient } from './sign-in-providers'
import { registrationOpenTo } from './site-sign-in'

/**
 * Sign-in through an external provider the site offers: to sign in, to claim a one-time link by linking the
 * identity to that link's account, or to link it to the account signed in to this browser. The browser leaves for the
 * provider and comes back to `GET /callback`, which ends at the SPA's `/#/signed-in?result=…&to=…`.
 */
export const providerRoutes = new Hono<App>()
const route = hostedRoute(providerRoutes)

/** Binds a provider sign-in to the browser that started it. Lax, so it comes back with the provider's top-level redirect. */
const PROVIDER_COOKIE = '__Host-testready_provider'
const providerCookie = { secure: true, httpOnly: true, sameSite: 'Lax', path: '/', maxAge: LOGIN_TTL } as const

/** An SPA route path to return to: one absolute path of the hash router, never another origin. */
const returnPath = z.string().max(providerSignInLimits.returnPathChars).regex(/^\/(?!\/)[^\s\\]*$/)
const providerId = idField
const startBody = z.discriminatedUnion('purpose', [
  z.strictObject({ provider: providerId, purpose: z.literal('sign_in'), returnTo: returnPath }),
  z.strictObject({ provider: providerId, purpose: z.literal('claim'), token: linkTokenField, returnTo: returnPath }),
  z.strictObject({ provider: providerId, purpose: z.literal('link'), returnTo: returnPath }),
]) satisfies z.ZodType<ProviderSignInStart>

route('POST', '/start', 'public', async c => {
  const body = await parsed(c, startBody)
  const provider = await providerClient(c.env, body.provider)
  if (!provider) return notFound(c)
  let claimedLink: string | null = null
  let userId: string | null = null
  if (body.purpose === 'claim') {
    claimedLink = await digest(body.token)
    if (!await claimableLink(c.env.DB, claimedLink)) return c.json({ error: 'link_invalid' }, 404)
  }
  if (body.purpose === 'link') {
    // Linking needs the person's own browser session; an agent's session never links anything.
    const actor = await sessionAccount(c)
    if (!actor || actor.agentAccess) return c.json({ error: 'sign_in_required' }, 401)
    userId = actor.id
  }
  const { state, nonce, verifier, url } = await beginProviderSignIn(c.env, provider)
  const browser = randomToken()
  await c.env.DB.prepare(`INSERT INTO provider_sign_ins (state_digest, browser_digest, provider, purpose, nonce, verifier, link_digest,
    user_id, return_to, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .bind(await digest(state), await digest(browser), provider.id, body.purpose, nonce, verifier, claimedLink, userId,
      body.returnTo, Date.now() + LOGIN_TTL * 1000).run()
  setCookie(c, PROVIDER_COOKIE, browser, providerCookie)
  return c.json({ url })
})

interface PendingSignIn {
  provider: string
  purpose: ProviderSignInPurpose
  nonce: string
  verifier: string
  linkDigest: string | null
  userId: string | null
  returnTo: string
}

/** Ends a provider sign-in at the SPA, which reports `result` and goes on to `to`. */
const finished = (c: RequestContext, result: ProviderSignInResult, to = '/') =>
  c.redirect(`/#/signed-in?result=${result}&to=${encodeURIComponent(to)}`, 303)

route('GET', '/callback', 'public', async c => {
  const state = c.req.query('state')
  const browser = getCookie(c, PROVIDER_COOKIE)
  setCookie(c, PROVIDER_COOKIE, '', { ...providerCookie, maxAge: 0 })
  if (!state || !browser) return finished(c, 'failed')
  const pending = await c.env.DB.prepare(`DELETE FROM provider_sign_ins WHERE state_digest = ? AND browser_digest = ? AND expires_at > ?
    RETURNING provider, purpose, nonce, verifier, link_digest AS linkDigest, user_id AS userId, return_to AS returnTo`)
    .bind(await digest(state), await digest(browser), Date.now()).first<PendingSignIn>()
  if (!pending) return finished(c, 'failed')
  const provider = await providerClient(c.env, pending.provider)
  const identity = provider && await completeProviderSignIn(c.env, provider, new URL(c.req.url).search, { state, ...pending })
    .catch((error: unknown) => {
      // The callback query carries the authorization code, so only the error class and the request ID are logged.
      const failure = error instanceof Error ? { error: error.name, code: (error as Error & { code?: string }).code } : { error: typeof error }
      console.warn('TestReady provider sign-in failed', { requestId: c.req.header('CF-Ray'), provider: pending.provider, ...failure })
      return null
    })
  if (!provider || !identity) return finished(c, 'failed', pending.returnTo)
  // Audit entries name the provider as the site called it then.
  const result = await (pending.purpose === 'sign_in' ? signIn(c, provider.name, identity)
    : pending.purpose === 'claim' ? claim(c, provider.name, identity, pending.linkDigest!)
      : link(c, provider.name, identity, pending.userId!))
  return finished(c, result, pending.returnTo)
})

interface Identity { issuer: string; subject: string; email: string | null; verifiedEmail: string | null; name: string | null }

/** The account `identity` is linked to (SQL over its issuer and subject, bound in that order). */
const identityAccount = '(SELECT user_id FROM auth_identities WHERE issuer = ? AND subject = ?)'
const linkedTo = (c: RequestContext, identity: Identity) =>
  c.env.DB.prepare(`SELECT ${identityAccount} AS userId`).bind(identity.issuer, identity.subject).first<string | null>('userId')

/**
 * The statement that links `identity` to account `account` as `id`, while `condition` holds (both SQL over the `?`
 * arguments in `args`) and no account holds the identity yet.
 */
function linkIdentity(c: RequestContext, id: string, identity: Identity, account: string, condition: string, args: readonly unknown[]) {
  const now = Date.now()
  return c.env.DB.prepare(`
    INSERT INTO auth_identities (id, user_id, issuer, subject, email, created_at, last_used_at)
    SELECT ?, u.id, ?, ?, ?, ?, ? FROM users u WHERE u.id = ${account} AND ${condition}
      AND NOT EXISTS (SELECT 1 FROM auth_identities WHERE issuer = ? AND subject = ?)
  `).bind(id, identity.issuer, identity.subject, identity.email, now, now, ...args, identity.issuer, identity.subject)
}

/** Signs in to the active account the identity is linked to, or registers one when the site allows it. */
async function signIn(c: RequestContext, providerName: string, identity: Identity): Promise<ProviderSignInResult> {
  const token = randomToken()
  const { DB } = c.env
  const [, issued] = await DB.batch([
    DB.prepare('UPDATE auth_identities SET last_used_at = ? WHERE issuer = ? AND subject = ?').bind(Date.now(), identity.issuer, identity.subject),
    await new IdentityRepository(DB).sessionStatement(token, identityAccount, [identity.issuer, identity.subject]),
  ])
  if (issued!.meta.changes === 1) {
    await startSession(c, token)
    return 'signed_in'
  }
  return await linkedTo(c, identity) ? 'failed' : register(c, providerName, identity)
}

/**
 * Creates an active account with no permissions of its own for an identity linked to none, in one batch, while the site
 * allows registration for its provider-verified email's domain: the account (named as the provider names the person, and
 * with the email unless another account has it), its membership of the site's registration group if the owner named one,
 * the linked identity, the browser's session, and the audit entry.
 */
async function register(c: RequestContext, providerName: string, identity: Identity): Promise<ProviderSignInResult> {
  const email = identity.verifiedEmail
  if (!email) return 'not_linked'
  const { DB } = c.env
  const id = newId()
  const token = randomToken()
  const name = (identity.name?.trim() || email).slice(0, peopleLimits.accountName)
  const created = 'EXISTS (SELECT 1 FROM users WHERE id = ?)'
  const [registered] = await DB.batch([
    DB.prepare(`INSERT INTO users (id, name, email, status)
      SELECT ?1, ?2, CASE WHEN EXISTS (SELECT 1 FROM users WHERE email = ?3 COLLATE NOCASE) THEN NULL ELSE ?3 END, 'active'
      WHERE ${registrationOpenTo('?4')} AND NOT EXISTS (SELECT 1 FROM auth_identities WHERE issuer = ?5 AND subject = ?6)`)
      .bind(id, name, email, email.slice(email.lastIndexOf('@') + 1).toLowerCase(), identity.issuer, identity.subject),
    DB.prepare(`INSERT INTO group_members (group_id, user_id) SELECT registration_group_id, ?1 FROM site_sign_in_settings
      WHERE id = 1 AND registration_group_id IS NOT NULL AND EXISTS (SELECT 1 FROM users WHERE id = ?1)`).bind(id),
    linkIdentity(c, newId(), identity, '?', created, [id, id]),
    await new IdentityRepository(DB).sessionStatement(token, '?', [id, id], created),
    auditStatement(DB, { actor: id, session: await digest(token), target: id, action: 'account.registered', detail: { provider: providerName } }, { sql: created, args: [id] }),
  ])
  if (registered!.meta.changes !== 1) return 'not_linked'
  await startSession(c, token)
  return 'registered'
}

/**
 * Claims the one-time link whose token digest is `tokenDigest` with the identity, in one batch: links the identity while
 * the link is still claimable, uses the link, activates an invited account, starts the browser's session, and records
 * the link and that the account joined or recovered access.
 */
async function claim(c: RequestContext, providerName: string, identity: Identity, tokenDigest: string): Promise<ProviderSignInResult> {
  const { DB } = c.env
  const link = await claimableLink(DB, tokenDigest)
  if (!link) return 'link_invalid'
  const id = newId()
  const token = randomToken()
  const session = await digest(token)
  const linked = 'EXISTS (SELECT 1 FROM auth_identities WHERE id = ?)'
  const [claimed] = await DB.batch([
    linkIdentity(c, id, identity, '?', linkAdmits('?', '?', '?'), [link.userId, tokenDigest, link.userId, Date.now()]),
    DB.prepare(`DELETE FROM account_links WHERE token_digest = ? AND ${linked}`).bind(tokenDigest, id),
    DB.prepare(`UPDATE users SET status = 'active' WHERE id = ? AND status = 'invited' AND ${linked}`).bind(link.userId, id),
    await new IdentityRepository(DB).sessionStatement(token, '?', [link.userId, id], linked),
    auditStatement(DB, { actor: link.userId, session, target: link.userId, action: 'account.identity_linked', detail: { provider: providerName } }, { sql: linked, args: [id] }),
    auditStatement(DB, { actor: link.userId, session, target: link.userId, action: link.purpose === 'invitation' ? 'account.joined' : 'account.recovered' },
      { sql: linked, args: [id] }),
  ])
  if (claimed!.meta.changes === 1) {
    await startSession(c, token)
    return 'joined'
  }
  // Another account holds the identity, or the link was used or expired meanwhile.
  return await linkedTo(c, identity) ? 'already_linked' : 'link_invalid'
}

/** Links the identity to the account that started the sign-in, while this browser is still signed in to it. */
async function link(c: RequestContext, providerName: string, identity: Identity, userId: string): Promise<ProviderSignInResult> {
  const { DB } = c.env
  const id = newId()
  const session = await sessionDigest(c)
  const [linked] = await DB.batch([
    linkIdentity(c, id, identity, '?', `u.id = ${browserAccount('?')}`, [userId, session]),
    auditStatement(DB, { actor: userId, session, target: userId, action: 'account.identity_linked', detail: { provider: providerName } }),
  ])
  if (linked!.meta.changes === 1) return 'linked'
  // The identity was linked already (to this account, which is fine, or to another), or the browser signed out meanwhile.
  const owner = await linkedTo(c, identity)
  if (owner) return owner === userId ? 'linked' : 'already_linked'
  return 'failed'
}
