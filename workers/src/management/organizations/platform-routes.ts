import { Hono } from 'hono'
import { z } from 'zod'
import { organizationInput, requestBodyLimits, type SignInProviderSettings } from '@testready/shared'
import { platformAudit } from '../../access/audit'
import { platformRoute } from '../../access/routes'
import { byOperator, endSessions, signedInAccount } from '../../access/accounts/sessions'
import { revokeAgentGrants } from '../../platform/web/agent-endpoints'
import { fail, requestBodyLimit, type App, type RequestContext } from '../../platform/web/http'
import { sessionDigest } from '../../platform/web/identity'
import { readAlone } from '../../platform/storage/reads'
import { idParam, notFound, parsed, sortCursor } from '../../platform/web/request'
import { issueRecoverySql } from '../../sign-in/links/link-sql'
import { newLinkToken } from '../../sign-in/links/links'
import { removeSignInProvider, saveSignInProvider, signInProviderBody } from '../../sign-in/providers/provider-settings'
import { providerCallbackUrl, signInProvidersRead } from '../../sign-in/providers/sign-in-providers'
import { createOrganization, listOrganizations } from './organizations'

/** What operators of the platform do: create organizations, offer sign-in providers, and recover accounts no organization may. */
export const platformRoutes = new Hono<App>()
const route = platformRoute(platformRoutes)
const bodySize = requestBodyLimit(requestBodyLimits.management)
const operatorOf = async (c: RequestContext) => ({ actor: c.get('account').id, session: await sessionDigest(c) })
/** The answer when an operator's write did nothing: they are one no longer, or `otherwise`. */
async function refused(c: RequestContext, otherwise: () => Response) {
  const account = await signedInAccount(c.env.DB, await sessionDigest(c))
  if (!account) return fail(c, 'sign_in_required', 401)
  return account.operator ? otherwise() : fail(c, 'not_allowed', 403)
}

route('GET', '/organizations', 'operator', async c => c.json(await listOrganizations(c.env.DB, sortCursor(c.req.query('cursor'), 2))))
route('POST', '/organizations', 'operator', bodySize, async c => {
  const input = await parsed(c, organizationInput)
  const created = await createOrganization(c.env.DB, { ...await operatorOf(c), origin: c.env.APP_ORIGIN }, input)
  if (created === 'slug_taken') return fail(c, 'slug_taken', 409)
  return created ? c.json(created, 201) : refused(c, () => fail(c, 'management_conflict', 409))
})

const providers = async (c: RequestContext) => readAlone(signInProvidersRead(c.env.DB))
/** The providers, and the address each one's client registers as its redirect URI. */
route('GET', '/sign-in-providers', 'operator', async c => c.json({ providers: await providers(c) satisfies SignInProviderSettings[], redirectUri: providerCallbackUrl(c.env).href }))

route('PUT', '/sign-in-providers/:id', 'operator', bodySize, async c => {
  const id = idParam(c, 'id')
  const saved = await saveSignInProvider(c.env, await operatorOf(c), id, await parsed(c, signInProviderBody))
  if (saved === 'taken') return fail(c, 'sign_in_provider_taken', 409)
  if (saved === 'unreachable') return fail(c, 'sign_in_provider_unreachable', 400)
  if (saved === 'conflict') return refused(c, () => fail(c, 'management_conflict', 409))
  return c.json((await providers(c)).find(provider => provider.id === id))
})

route('DELETE', '/sign-in-providers/:id', 'operator', async c =>
  await removeSignInProvider(c.env.DB, await operatorOf(c), idParam(c, 'id')) ? c.body(null, 204) : refused(c, () => notFound(c)))

/** Issues a link that recovers any account but the operator's own, after removing every way it signs in when asked. */
route('POST', '/accounts/:id/recovery', 'operator', async c => {
  const id = idParam(c, 'id')
  const { removeSignInMethods } = await parsed(c, z.strictObject({ removeSignInMethods: z.boolean() }))
  const { DB } = c.env
  const { actor, session } = await operatorOf(c)
  const { url, tokenDigest } = await newLinkToken(c.env.APP_ORIGIN)
  const allowed = `?1 <> ?3 AND ${byOperator('?2')} AND EXISTS (SELECT 1 FROM accounts WHERE id = ?1 AND status = 'active')`
  const args = [id, session, actor]
  const removal = removeSignInMethods ? [
    platformAudit(DB, actor, { action: 'account.sign_in_methods_removed', target: id }, { sql: allowed, args }),
    ...['passkeys', 'auth_identities'].map(table => DB.prepare(`DELETE FROM ${table} WHERE account_id = ?1 AND ${allowed}`).bind(...args)),
    ...endSessions(DB, '?1', args, allowed),
  ] : []
  const results = await DB.batch<{ expiresAt: number }>([
    ...removal,
    DB.prepare(issueRecoverySql('?4', '?5', `account.id = ?1 AND ${allowed}`)).bind(...args, tokenDigest, Date.now()),
    platformAudit(DB, actor, { action: 'account.link_issued', target: id }),
  ])
  const link = results[removal.length]!.results[0]
  if (!link) return refused(c, () => notFound(c))
  if (removeSignInMethods) await revokeAgentGrants(c.env.OAUTH_PROVIDER, id)
  return c.json({ url, expiresAt: link.expiresAt })
})
