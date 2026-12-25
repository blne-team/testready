import { Hono } from 'hono'
import { agentRolesInput, passkeyLimits, type AccountSignInMethods, type AgentPlaces, type LinkedIdentity, type Passkey } from '@testready/shared'
import { z } from 'zod'
import { AgentConnections } from '../../access/accounts/agents'
import { platformAudit, type PlatformEntry } from '../../access/audit'
import { platformRoute } from '../../access/routes'
import { lastOwner } from '../../access/sql/rule'
import { removeSpaces } from '../../access/sql/resources'
import { browserAccount, signedInAccount } from '../../access/accounts/sessions'
import { revokeAgentGrants } from '../../platform/web/agent-endpoints'
import { AuditSql, auditSql } from '../../platform/audit'
import { fail, type App, type RequestContext } from '../../platform/web/http'
import { sessionDigest } from '../../platform/web/identity'
import { idParam, notFound, parsed, sortCursor } from '../../platform/web/request'
import { joinStatements, linkOfToken, linkTokenField } from '../links/links'
import { passkeyName, registrationCredential, registrationOptions, verifiedPasskey } from './passkeys'

/** The person's own account: how they sign in, the agents they connected, joining another organization, and deleting it. No agent reaches any of it. */
export const accountRoutes = new Hono<App>()
const route = platformRoute(accountRoutes)

/** Every statement here is the account's own browser session's: `?1` is the account and `?2` the digest of the session. */
const ownAccount = `?1 = ${browserAccount('?2')}`
const own = async (c: RequestContext) => [c.get('account').id, await sessionDigest(c)] as const

const bodies = {
  agentRoles: z.strictObject({ roles: agentRolesInput }),
  add: z.strictObject({ name: passkeyName, credential: registrationCredential }),
  rename: z.strictObject({ name: passkeyName }),
  join: z.strictObject({ token: linkTokenField }),
}
const passkeyFields = 'id, name, created_at AS createdAt, last_used_at AS lastUsedAt, backed_up AS backedUp'
type PasskeyRow = Omit<Passkey, 'backedUp'> & { backedUp: number }
const passkeyOf = (row: PasskeyRow): Passkey => ({ ...row, backedUp: row.backedUp === 1 })
const atPasskeyLimit = async (c: RequestContext) => (await c.env.DB.prepare('SELECT COUNT(*) AS count FROM passkeys WHERE account_id = ?')
  .bind(c.get('account').id).first<number>('count'))! >= passkeyLimits.perAccount

/** The name of the provider the platform offers for the issuer of identity `identity` (a row alias), or the issuer itself. */
const providerName = (identity: string) => `COALESCE((SELECT name FROM sign_in_providers WHERE issuer = ${identity}.issuer), ${identity}.issuer)`

/** How the account is reached: its passkeys, the identities it linked, each named by its provider, and its agents. */
route('GET', '/sign-in-methods', 'account', async c => {
  const mine = await own(c)
  const [[passkeys, identities], agents] = await Promise.all([c.env.DB.batch([
    c.env.DB.prepare(`SELECT ${passkeyFields} FROM passkeys WHERE account_id = ?1 AND ${ownAccount} ORDER BY id`).bind(...mine),
    c.env.DB.prepare(`SELECT identity.id, (SELECT id FROM sign_in_providers WHERE issuer = identity.issuer) AS providerId, ${providerName('identity')} AS provider,
        identity.email, identity.created_at AS createdAt, identity.last_used_at AS lastUsedAt
      FROM auth_identities identity WHERE identity.account_id = ?1 AND ${ownAccount} ORDER BY identity.id`).bind(...mine),
  ]), new AgentConnections(c.env.DB).list(mine[1])])
  return c.json({ passkeys: (passkeys!.results as PasskeyRow[]).map(passkeyOf), identities: identities!.results as LinkedIdentity[], agents } satisfies AccountSignInMethods)
})

/** Where the person may let an agent work, and the roles they may give it at one of these places. */
route('GET', '/agent-places/:organization', 'account', async c =>
  c.json(await new AgentConnections(c.env.DB).spots(idParam(c, 'organization'), await sessionDigest(c), sortCursor(c.req.query('cursor'), 3)) satisfies AgentPlaces))
route('GET', '/agent-places/:organization/:place', 'account', async c =>
  c.json({ roles: await new AgentConnections(c.env.DB).lent(idParam(c, 'organization'), await sessionDigest(c), idParam(c, 'place')) }))
/** The roles the person's agent holds, in place of those it had. */
route('PUT', '/agents/:organization/:id/roles', 'account', async c => {
  const { roles } = await parsed(c, bodies.agentRoles)
  return await new AgentConnections(c.env.DB).setRoles(idParam(c, 'organization'), await sessionDigest(c), idParam(c, 'id'), roles) ? c.body(null, 204) : notFound(c)
})
route('DELETE', '/agents/:organization/:id', 'account', async c => {
  const id = idParam(c, 'id')
  const [account, session] = await own(c)
  if (!await new AgentConnections(c.env.DB).disconnect(idParam(c, 'organization'), session, id)) return notFound(c)
  await revokeAgentGrants(c.env.OAUTH_PROVIDER, account, [id])
  return c.body(null, 204)
})

route('POST', '/passkeys/options', 'account', async c => {
  if (await atPasskeyLimit(c)) return fail(c, 'passkey_limit', 409)
  const { id, name } = c.get('account')
  const webauthnUserId = await c.env.DB.prepare('SELECT webauthn_user_id FROM accounts WHERE id = ?').bind(id).first<string>('webauthn_user_id')
  return c.json(await registrationOptions(c, { id, name, email: null, webauthnUserId: webauthnUserId! }))
})

route('POST', '/passkeys', 'account', async c => {
  const { name, credential } = await parsed(c, bodies.add)
  const [account, session] = await own(c)
  const passkey = await verifiedPasskey(c, account, credential, name)
  if (!passkey) return fail(c, 'passkey_failed', 400)
  const [stored] = await c.env.DB.batch([
    passkey.store(account, ownAccount, [account, session]),
    platformAudit(c.env.DB, account, { action: 'account.passkey_added', target: account, detail: { name } }),
  ])
  if (!stored!.results.length) {
    // The session ended, the account filled its passkeys, or an account already holds the credential.
    if (!await signedInAccount(c.env.DB, session)) return fail(c, 'sign_in_required', 401)
    return await atPasskeyLimit(c) ? fail(c, 'passkey_limit', 409) : fail(c, 'passkey_failed', 400)
  }
  return c.json(passkeyOf((await c.env.DB.prepare(`SELECT ${passkeyFields} FROM passkeys WHERE id = ?`).bind(passkey.id).first<PasskeyRow>())!), 201)
})

route('PATCH', '/passkeys/:id', 'account', async c => {
  const id = idParam(c, 'id')
  const { name } = await parsed(c, bodies.rename)
  const renamed = await c.env.DB.prepare(`UPDATE passkeys SET name = ?3 WHERE id = ?4 AND account_id = ?1 AND ${ownAccount}`).bind(...await own(c), name, id).run()
  return renamed.meta.changes === 1 ? c.body(null, 204) : notFound(c)
})

/**
 * Removes the account's sign-in method in the route's `id` from `table`, never its last one (an account without one could
 * not sign in again), recording what it was with `entry`, whose detail reads the row, aliased `method`.
 */
async function removeMethod(c: RequestContext, table: 'passkeys' | 'auth_identities', entry: (account: string) => PlatformEntry) {
  const id = idParam(c, 'id')
  const [account, session] = await own(c)
  const { DB } = c.env
  const [, removed] = await DB.batch([
    platformAudit(DB, account, entry(account), {
      from: `${table} method`, args: [account, session, id],
      sql: `method.id = ?3 AND method.account_id = ?1 AND ${ownAccount}
        AND (SELECT COUNT(*) FROM passkeys WHERE account_id = ?1) + (SELECT COUNT(*) FROM auth_identities WHERE account_id = ?1) > 1`,
    }),
    DB.prepare(`DELETE FROM ${table} WHERE id = ? AND changes() = 1 RETURNING id`).bind(id),
  ])
  if (removed!.results.length) return c.body(null, 204)
  return await DB.prepare(`SELECT 1 FROM ${table} WHERE id = ? AND account_id = ?`).bind(id, account).first() ? fail(c, 'last_sign_in_method', 409) : notFound(c)
}
route('DELETE', '/passkeys/:id', 'account', c => removeMethod(c, 'passkeys', target =>
  ({ action: 'account.passkey_removed', target, detail: new AuditSql("json_object('name', method.name)") })))
route('DELETE', '/identities/:id', 'account', c => removeMethod(c, 'auth_identities', target =>
  ({ action: 'account.identity_unlinked', target, detail: new AuditSql(`json_object('provider', ${providerName('method')})`) })))

/** Joins the organization that invitation `token` is for with the account signed in; someone who already belongs leaves the link unused. */
route('POST', '/memberships', 'account', async c => {
  const { token } = await parsed(c, bodies.join)
  const link = await linkOfToken(c.env.DB, token)
  if (link?.purpose !== 'invitation') return fail(c, 'link_invalid', 404)
  const [account, session] = await own(c)
  const [joined] = await c.env.DB.batch(joinStatements(c.env.DB, link, account, session))
  if (joined!.results.length) return c.json({ organizationId: link.organizationId }, 201)
  const member = await c.env.DB.prepare('SELECT 1 FROM memberships WHERE organization_id = ? AND account_id = ?').bind(link.organizationId, account).first()
  return member ? fail(c, 'already_member', 409) : fail(c, 'link_invalid', 404)
})

/**
 * Deletes the account with every membership and its records, in every organization, unless an organization would be left
 * without an owner. The status is set first, while that is checked, and the rest follows from it in the same batch.
 */
route('DELETE', '/', 'account', async c => {
  const { DB } = c.env
  const mine = await own(c)
  const deleted = `EXISTS (SELECT 1 FROM accounts WHERE id = ?1 AND status = 'deleted')`
  const [marked] = await DB.batch([
    DB.prepare(`UPDATE accounts SET status = 'deleted' WHERE id = ?1 AND ${ownAccount}
      AND NOT EXISTS (SELECT 1 FROM memberships held WHERE held.account_id = ?1 AND held.status = 'active' AND ${lastOwner('held.organization_id', 'held.id')}) RETURNING id`).bind(...mine),
    platformAudit(DB, mine[0], { action: 'account.deleted', target: auditSql('gone.id'), detail: new AuditSql("json_object('name', gone.name)") },
      { from: 'accounts gone', sql: `gone.id = ?1 AND gone.status = 'deleted'`, args: [mine[0]] }),
    ...removeSpaces(DB, `SELECT organization_id, id FROM memberships WHERE account_id = ?1 AND ${deleted}`, [mine[0]]),
    DB.prepare("DELETE FROM accounts WHERE id = ? AND status = 'deleted'").bind(mine[0]),
  ])
  if (!marked!.results.length) return fail(c, 'last_owner', 409)
  await revokeAgentGrants(c.env.OAUTH_PROVIDER, mine[0])
  return c.body(null, 204)
})
