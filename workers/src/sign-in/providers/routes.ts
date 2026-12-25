import { Hono } from 'hono'
import { getCookie, setCookie } from 'hono/cookie'
import { newId, peopleLimits, providerReturnUrl, providerSignInLimits, providerSignInPurposes, secondMs, sessionLimits, type ProviderSignInPurpose, type ProviderSignInResult, type ProviderSignInStart } from '@testready/shared'
import { z } from 'zod'
import { organizationAudit, platformAudit } from '../../access/audit'
import { platformRoute } from '../../access/routes'
import { browserAccount, sessionStatement, signedInAccount } from '../../access/accounts/sessions'
import { personalRoleStatement } from '../../access/sql/resources'
import { apiRoute, authEndpoints } from '../../platform/web/auth-endpoints'
import { digest, randomToken } from '../../platform/crypto/digest'
import { fail, type App, type RequestContext } from '../../platform/web/http'
import { sessionDigest, startSession } from '../../platform/web/identity'
import { idField, notFound, parsed } from '../../platform/web/request'
import { beginProviderSignIn, completeProviderSignIn, providerClient } from './sign-in-providers'
import { claimableLink, invitedHandle, joinStatements, linkOfToken, linkTokenField, recoveryOpen } from '../links/links'
import { newAccountStatement } from '../links/new-account'
import { registrationOpenTo } from '../links/organization-door'

/**
 * Sign-in through an external provider the platform offers: to sign in, to claim a one-time link, to link the identity to the
 * account signed in to this browser, or to register in an organization that lets people. The browser leaves for the
 * provider and comes back to `GET` `authEndpoints.providerCallback`, which ends at the SPA's page `providerReturnUrl`.
 */
export const providerRoutes = new Hono<App>()
const route = platformRoute(providerRoutes)

/** Binds a provider sign-in to the browser that started it. Lax, so it comes back with the provider's top-level redirect. */
const PROVIDER_COOKIE = '__Host-testready_provider'
const providerCookie = { secure: true, httpOnly: true, sameSite: 'Lax', path: '/', maxAge: sessionLimits.ceremonyMs / secondMs } as const

/** An SPA route path to return to: one absolute path of the hash router, never another origin. */
const returnPath = z.string().max(providerSignInLimits.returnPathChars).regex(/^\/(?!\/)[^\s\\]*$/)
const providerId = idField
const startBody = z.strictObject({
  provider: providerId, purpose: z.enum(providerSignInPurposes), token: linkTokenField.optional(),
  organization: idField.optional(), returnTo: returnPath,
}).refine(body => (body.purpose === 'claim') === (body.token !== undefined), { message: 'A claim, and only a claim, names its link' })
  .refine(body => (body.purpose === 'register') === (body.organization !== undefined), { message: 'A registration, and only one, names its organization' }) satisfies
  z.ZodType<ProviderSignInStart>

route('POST', apiRoute(authEndpoints.providerStart), 'public', async c => {
  const body = await parsed(c, startBody)
  const provider = await providerClient(c.env, body.provider)
  if (!provider) return notFound(c)
  let claimedLink: string | null = null
  let accountId: string | null = null
  if (body.purpose === 'claim') {
    const link = await linkOfToken(c.env.DB, body.token!)
    if (!link) return fail(c, 'link_invalid', 404)
    claimedLink = link.tokenDigest
  }
  if (body.purpose === 'link') {
    // Linking needs the person's own browser session; an agent's session never links anything.
    const account = await signedInAccount(c.env.DB, await sessionDigest(c))
    if (!account) return fail(c, 'sign_in_required', 401)
    accountId = account.id
  }
  const { state, nonce, verifier, url } = await beginProviderSignIn(c.env, provider)
  const browser = randomToken()
  await c.env.DB.prepare(`INSERT INTO provider_sign_ins (state_digest, browser_digest, provider, purpose, nonce, verifier, link_digest,
    account_id, organization_id, return_to, expires_at) SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11 WHERE ?9 IS NULL OR EXISTS (SELECT 1 FROM organizations WHERE id = ?9 AND status = 'active')`)
    .bind(await digest(state), await digest(browser), provider.id, body.purpose, nonce, verifier, claimedLink, accountId,
      body.organization ?? null, body.returnTo, Date.now() + sessionLimits.ceremonyMs).run()
  setCookie(c, PROVIDER_COOKIE, browser, providerCookie)
  return c.json({ url })
})

interface PendingSignIn {
  provider: string
  purpose: ProviderSignInPurpose
  nonce: string
  verifier: string
  linkDigest: string | null
  accountId: string | null
  organizationId: string | null
  returnTo: string
}

/** Ends a provider sign-in at the SPA, which reports `result` and goes on to `to`. */
const finished = (c: RequestContext, result: ProviderSignInResult, to = '/') => c.redirect(providerReturnUrl(c.env.APP_ORIGIN, result, to), 303)

route('GET', apiRoute(authEndpoints.providerCallback), 'public', async c => {
  const state = c.req.query('state')
  const browser = getCookie(c, PROVIDER_COOKIE)
  setCookie(c, PROVIDER_COOKIE, '', { ...providerCookie, maxAge: 0 })
  if (!state || !browser) return finished(c, 'failed')
  const pending = await c.env.DB.prepare(`DELETE FROM provider_sign_ins WHERE state_digest = ? AND browser_digest = ? AND expires_at > ?
    RETURNING provider, purpose, nonce, verifier, link_digest AS linkDigest, account_id AS accountId, organization_id AS organizationId, return_to AS returnTo`)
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
  const result = await (pending.purpose === 'sign_in' ? signIn(c, identity)
    : pending.purpose === 'claim' ? claim(c, provider.name, identity, pending.linkDigest!)
      : pending.purpose === 'link' ? link(c, provider.name, identity, pending.accountId!)
        : register(c, provider.name, identity, pending.organizationId!))
  return finished(c, result, pending.returnTo)
})

interface Identity { issuer: string; subject: string; email: string | null; verifiedEmail: string | null; name: string | null }

/** The account `identity` is linked to, or null. */
const linkedTo = (c: RequestContext, identity: Identity) => c.env.DB.prepare('SELECT account_id FROM auth_identities WHERE issuer = ? AND subject = ?')
  .bind(identity.issuer, identity.subject).first<string>('account_id')

/**
 * The statement that links `identity` to account `account` while `condition` (SQL over `args`, from ?1) holds and no account
 * holds the identity yet. It returns a row when it did.
 */
function linkStatement(c: RequestContext, identity: Identity, account: string, condition: string, args: readonly unknown[]) {
  const at = (index: number) => `?${args.length + index}`
  return c.env.DB.prepare(`INSERT INTO auth_identities (id, account_id, issuer, subject, email, created_at, last_used_at)
    SELECT ${at(1)}, ${at(2)}, ${at(3)}, ${at(4)}, ${at(5)}, ${at(6)}, ${at(6)} WHERE ${condition}
      AND NOT EXISTS (SELECT 1 FROM auth_identities WHERE issuer = ${at(3)} AND subject = ${at(4)}) RETURNING id`)
    .bind(...args, newId(), account, identity.issuer, identity.subject, identity.email, Date.now())
}
const accountExists = 'EXISTS (SELECT 1 FROM accounts WHERE id = ?1)'

/** Starts a session for the account the identity is linked to, while it is active; whether it did. */
async function startFor(c: RequestContext, identity: Identity, account: string) {
  const { DB } = c.env
  const token = randomToken()
  const [, issued] = await DB.batch([
    DB.prepare('UPDATE auth_identities SET last_used_at = ? WHERE issuer = ? AND subject = ?').bind(Date.now(), identity.issuer, identity.subject),
    await sessionStatement(DB, token, '?1', [account]),
  ])
  if (issued!.results.length) await startSession(c, token)
  return issued!.results.length > 0
}

async function signIn(c: RequestContext, identity: Identity): Promise<ProviderSignInResult> {
  const account = await linkedTo(c, identity)
  if (!account) return 'not_linked'
  return await startFor(c, identity, account) ? 'signed_in' : 'failed'
}

/**
 * Registers in organization `organization` while it lets people join without an invitation: anyone, or those whose
 * provider-verified email is in its domains. They become a member of their own accord, in the group the organization chose
 * for them, with the account the identity is linked to or a new one named as the provider names the person. The member
 * keeps the verified email unless another member has it. All of it happens in one batch, or none.
 */
async function register(c: RequestContext, providerName: string, identity: Identity, organization: string): Promise<ProviderSignInResult> {
  const known = await linkedTo(c, identity)
  const { DB } = c.env
  const member = known && await DB.prepare('SELECT 1 FROM memberships WHERE organization_id = ? AND account_id = ?').bind(organization, known).first()
  if (member) return await startFor(c, identity, known) ? 'already_member' : 'failed'
  const email = identity.verifiedEmail
  const [account, space, token] = [known ?? newId(), newId(), randomToken()]
  const session = await digest(token)
  const name = (identity.name?.trim() || email || providerName).slice(0, peopleLimits.accountName)
  const open = registrationOpenTo('?1', '?2')
  const door = [organization, email ? email.slice(email.lastIndexOf('@') + 1).toLowerCase() : '']
  const admitted = 'EXISTS (SELECT 1 FROM memberships WHERE organization_id = ?1 AND id = ?2)'
  const results = await DB.batch([
    ...known ? [] : [
      DB.prepare(`INSERT INTO accounts (id, name, created_at) SELECT ?3, ?4, ?5 WHERE ${open} AND NOT EXISTS (SELECT 1 FROM auth_identities WHERE issuer = ?6 AND subject = ?7)`)
        .bind(...door, account, name, Date.now(), identity.issuer, identity.subject),
      linkStatement(c, identity, account, accountExists, [account]),
    ],
    DB.prepare(`INSERT INTO resources (organization_id, id, kind) SELECT ?1, ?3, 'space' WHERE ${open} AND EXISTS (SELECT 1 FROM accounts WHERE id = ?4 AND status = 'active')
      AND NOT EXISTS (SELECT 1 FROM memberships WHERE organization_id = ?1 AND account_id = ?4)`).bind(...door, space, account),
    DB.prepare(`INSERT INTO memberships (organization_id, id, account_id, name, email, status, created_at)
      SELECT organization_id, id, ?3, ?4, CASE WHEN EXISTS (SELECT 1 FROM memberships WHERE organization_id = ?1 AND email = ?5 COLLATE NOCASE) THEN NULL ELSE ?5 END, 'active', ?6
      FROM resources WHERE organization_id = ?1 AND id = ?2`).bind(organization, space, account, name, email, Date.now()),
    personalRoleStatement(DB, organization, space),
    DB.prepare(`INSERT INTO group_members (organization_id, member_id, group_id) SELECT ?1, ?2, registration_group_id FROM organization_settings
      WHERE organization_id = ?1 AND registration_group_id IS NOT NULL AND ${admitted}`).bind(organization, space),
    // Belonging to one more organization ends a recovery link that staff of another may have issued.
    DB.prepare(`DELETE FROM recovery_links WHERE account_id = ?3 AND ${admitted}`).bind(organization, space, account),
    organizationAudit(DB, { organization, session }, { action: 'member.registered', target: space, actor: space, detail: { provider: providerName } },
      { sql: 'EXISTS (SELECT 1 FROM memberships WHERE organization_id = ?1 AND id = ?3)', args: [space] }),
    await sessionStatement(DB, token, '?1', [account, organization, space], 'EXISTS (SELECT 1 FROM memberships WHERE organization_id = ?2 AND id = ?3)'),
  ])
  if (!results.at(-1)!.results.length) return 'not_linked'
  await startSession(c, token)
  return 'registered'
}

/**
 * Claims the one-time link whose token has digest `tokenDigest` with the identity. A recovery link gains the identity as a
 * way to sign in. An invitation is joined with the account the identity is linked to, or with a new one it creates.
 */
async function claim(c: RequestContext, providerName: string, identity: Identity, tokenDigest: string): Promise<ProviderSignInResult> {
  const { DB } = c.env
  const [link, known] = await Promise.all([claimableLink(DB, tokenDigest), linkedTo(c, identity)])
  if (!link) return 'link_invalid'
  const token = randomToken()
  const session = await digest(token)
  const linked = (account: string) => platformAudit(DB, account, { action: 'account.identity_linked', target: account, detail: { provider: providerName } })
  if (link.purpose === 'recovery') {
    const account = link.accountId
    if (known && known !== account) return 'already_linked'
    const results = await DB.batch([
      linkStatement(c, identity, account, recoveryOpen('?1', '?2', '?3'), [tokenDigest, account, Date.now()]),
      linked(account),
      DB.prepare(`DELETE FROM recovery_links WHERE token_digest = ?1 AND EXISTS (SELECT 1 FROM auth_identities WHERE issuer = ?2 AND subject = ?3 AND account_id = ?4) RETURNING account_id`)
        .bind(tokenDigest, identity.issuer, identity.subject, account),
      platformAudit(DB, account, { action: 'account.recovered', target: account }),
      await sessionStatement(DB, token, '?1', [account], 'changes() > 0'),
    ])
    if (!results.at(-1)!.results.length) return 'link_invalid'
  } else {
    const account = known ?? newId()
    const results = await DB.batch([
      ...known ? [] : [
        newAccountStatement(DB, { id: account, name: link.name, handle: await invitedHandle(tokenDigest) }, link,
          { sql: 'NOT EXISTS (SELECT 1 FROM auth_identities WHERE issuer = ?1 AND subject = ?2)', args: [identity.issuer, identity.subject] }),
        linkStatement(c, identity, account, accountExists, [account]),
        linked(account),
      ],
      ...joinStatements(DB, link, account, session),
      // Someone who already belongs is signed in all the same, and the link stays for whom it was meant.
      await sessionStatement(DB, token, '?1', [account]),
    ])
    if (!results.at(-1)!.results.length) return 'link_invalid'
    const joined = await DB.prepare('SELECT 1 FROM memberships WHERE organization_id = ? AND id = ? AND account_id = ?').bind(link.organizationId, link.memberId, account).first()
    await startSession(c, token)
    return joined ? 'joined' : 'already_member'
  }
  await startSession(c, token)
  return 'joined'
}

/** Links the identity to the account that started the sign-in, while this browser is still signed in to it. */
async function link(c: RequestContext, providerName: string, identity: Identity, account: string): Promise<ProviderSignInResult> {
  const { DB } = c.env
  const [linked] = await DB.batch([
    linkStatement(c, identity, account, `?1 = ${browserAccount('?2')}`, [account, await sessionDigest(c)]),
    platformAudit(DB, account, { action: 'account.identity_linked', target: account, detail: { provider: providerName } }),
  ])
  if (linked!.results.length) return 'linked'
  // The identity was linked already (to this account, which is fine, or to another), or the browser signed out meanwhile.
  const holder = await linkedTo(c, identity)
  if (holder) return holder === account ? 'linked' : 'already_linked'
  return 'failed'
}
