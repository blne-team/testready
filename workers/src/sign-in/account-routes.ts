import { Hono } from 'hono'
import { passkeyLimits, type LinkedIdentity, type Passkey } from '@testready/shared'
import { z } from 'zod'
import { browserAccount, savesConversations } from '../platform/access-sql'
import type { AuditDetails } from '@testready/shared'
import { auditDetailSql, auditStatement, type AuditEntry, type AuditSql } from '../platform/audit'
import { hostedRoute, sessionAccount } from '../platform/authorization'
import { fail, type App, type RequestContext } from '../platform/http'
import { sessionDigest } from '../platform/identity'
import { passkeyName, registrationCredential, registrationOptions, verifiedPasskey } from './passkeys'
import { idParam, notFound, parsed } from '../platform/request'

/**
 * Self-service settings for the signed-in account: its preferences, its passkeys and the identities it linked at sign-in
 * providers. Agent sessions reach none of them.
 */
export const accountRoutes = new Hono<App>()
const route = hostedRoute(accountRoutes)

/**
 * Every statement here acts for the account's own browser session: its `?1` is the account and `?2` the digest of the
 * session, which must be live and the browser's.
 */
const ownBrowserAccount = `?1 = ${browserAccount('?2')}`

const preferencesBody = z.strictObject({ saveAiConversations: z.boolean() })

route('PUT', '/preferences', 'session', async c => {
  const { saveAiConversations } = await parsed(c, preferencesBody)
  const { DB } = c.env
  const actor = c.get('actor').id
  // Turning saving off also deletes the conversation content already saved: each tutor run's content, and the messages the
  // learner sent during a run, which its turn shows. Run traces follow the site's retention; questions and replies stay
  // with their conversations.
  const optedOut = `NOT ${savesConversations('?1')}`
  const [result] = await DB.batch([
    DB.prepare(`UPDATE users SET save_ai_conversations = ?3 WHERE id = ?1 AND ${ownBrowserAccount}`)
      .bind(actor, await sessionDigest(c), saveAiConversations ? 1 : 0),
    DB.prepare(`UPDATE tutor_runs SET content = NULL WHERE user_id = ?1 AND content IS NOT NULL AND ${optedOut}`).bind(actor),
    DB.prepare(`UPDATE tutor_turns SET steers = NULL WHERE steers IS NOT NULL AND ${optedOut}
      AND conversation_id IN (SELECT id FROM tutor_conversations WHERE user_id = ?1)`).bind(actor),
  ])
  return result!.meta.changes === 1 ? c.body(null, 204) : fail(c, 'sign_in_required', 401)
})

const passkeyBodies = {
  add: z.strictObject({ name: passkeyName, credential: registrationCredential }),
  rename: z.strictObject({ name: passkeyName }),
}
const passkeyFields = `id, name, created_at AS createdAt, last_used_at AS lastUsedAt, backed_up AS backedUp`
const passkeyOf = (row: Omit<Passkey, 'backedUp'> & { backedUp: number }): Passkey => ({ ...row, backedUp: row.backedUp === 1 })
/** Whether the signed-in account holds as many passkeys as it may. */
const atPasskeyLimit = async (c: RequestContext) => (await c.env.DB.prepare('SELECT COUNT(*) AS count FROM passkeys WHERE user_id = ?')
  .bind(c.get('actor').id).first<number>('count'))! >= passkeyLimits.perAccount

/** The signed-in account's passkeys, read from its browser session; Settings reads them with `GET /account/sign-in-methods`. */
export async function accountPasskeys(c: RequestContext) {
  const { results } = await c.env.DB.prepare(`SELECT ${passkeyFields} FROM passkeys WHERE user_id = ?1 AND ${ownBrowserAccount} ORDER BY id`)
    .bind(c.get('actor').id, await sessionDigest(c)).all<Parameters<typeof passkeyOf>[0]>()
  return results.map(passkeyOf)
}

route('POST', '/passkeys/options', 'session', async c => {
  if (await atPasskeyLimit(c)) return fail(c, 'passkey_limit', 409)
  const actor = c.get('actor')
  const { webauthnUserId } = (await c.env.DB.prepare('SELECT webauthn_user_id AS webauthnUserId FROM users WHERE id = ?')
    .bind(actor.id).first<{ webauthnUserId: string }>())!
  return c.json(await registrationOptions(c, { id: actor.id, name: actor.name, email: actor.email, webauthnUserId }))
})

route('POST', '/passkeys', 'session', async c => {
  const { name, credential } = await parsed(c, passkeyBodies.add)
  const actor = c.get('actor').id
  const passkey = await verifiedPasskey(c, actor, credential, name)
  if (!passkey) return fail(c, 'passkey_failed', 400)
  const session = await sessionDigest(c)
  const [stored] = await c.env.DB.batch([
    passkey.store(`? = ${browserAccount('?')}`, [actor, session]),
    auditStatement(c.env.DB, { actor, session, target: actor, action: 'account.passkey_added', detail: { name } }),
  ])
  if (stored!.meta.changes !== 1) {
    // The session ended, the account filled its passkeys, or an account already holds the credential.
    if (!await sessionAccount(c)) return fail(c, 'sign_in_required', 401)
    return await atPasskeyLimit(c) ? fail(c, 'passkey_limit', 409) : fail(c, 'passkey_failed', 400)
  }
  const row = await c.env.DB.prepare(`SELECT ${passkeyFields} FROM passkeys WHERE id = ?`).bind(passkey.id).first<Parameters<typeof passkeyOf>[0]>()
  return c.json(passkeyOf(row!), 201)
})

route('PATCH', '/passkeys/:id', 'session', async c => {
  const id = idParam(c, 'id')
  const { name } = await parsed(c, passkeyBodies.rename)
  const renamed = await c.env.DB.prepare(`UPDATE passkeys SET name = ?3 WHERE id = ?4 AND user_id = ?1 AND ${ownBrowserAccount}`)
    .bind(c.get('actor').id, await sessionDigest(c), name, id).run()
  return renamed.meta.changes === 1 ? c.body(null, 204) : notFound(c)
})

/** The name of the provider the site offers for identity `identity`'s issuer (a row alias), or the issuer itself. */
const providerName = (identity: string) => `COALESCE((SELECT name FROM sign_in_providers WHERE issuer = ${identity}.issuer), ${identity}.issuer)`

/** Whether account `?1` keeps another way to sign in besides the one being removed. */
const keepsSignInMethod = `(SELECT COUNT(*) FROM passkeys WHERE user_id = ?1) + (SELECT COUNT(*) FROM auth_identities WHERE user_id = ?1) > 1`

/**
 * Removes the account's sign-in method `id` from `table`, never its last one (an account without one could not sign in
 * again), recording what it was as `detail` (SQL over the row, aliased `method`). 204, 409 `last_sign_in_method`, or 404.
 */
async function removeSignInMethod<A extends 'account.passkey_removed' | 'account.identity_unlinked'>(c: RequestContext,
  table: 'passkeys' | 'auth_identities', action: A, detail: AuditSql<AuditDetails[A]>) {
  const id = idParam(c, 'id')
  const actor = c.get('actor').id
  const session = await sessionDigest(c)
  const [audited] = await c.env.DB.batch([
    auditStatement(c.env.DB, { actor, session, target: actor, action, detail } as AuditEntry<A>,
      { from: `${table} method`, sql: `method.id = ?3 AND method.user_id = ?1 AND ${ownBrowserAccount} AND ${keepsSignInMethod}`, args: [actor, session, id] }),
    c.env.DB.prepare(`DELETE FROM ${table} WHERE id = ? AND changes() = 1`).bind(id),
  ])
  if (audited!.meta.changes === 1) return c.body(null, 204)
  const exists = await c.env.DB.prepare(`SELECT 1 FROM ${table} WHERE id = ? AND user_id = ?`).bind(id, actor).first()
  return exists ? fail(c, 'last_sign_in_method', 409) : notFound(c)
}

route('DELETE', '/passkeys/:id', 'session', c =>
  removeSignInMethod(c, 'passkeys', 'account.passkey_removed', auditDetailSql<'account.passkey_removed'>({ name: 'method.name' })))

/**
 * The identities the signed-in account linked at sign-in providers, read from its browser session. An identity is named by
 * the provider the site offers for its issuer, or by the issuer once the site offers none.
 */
export async function accountIdentities(c: RequestContext) {
  const { results } = await c.env.DB.prepare(`SELECT identity.id, (SELECT id FROM sign_in_providers WHERE issuer = identity.issuer) AS providerId,
      ${providerName('identity')} AS provider, identity.email,
      identity.created_at AS createdAt, identity.last_used_at AS lastUsedAt
    FROM auth_identities identity WHERE identity.user_id = ?1 AND ${ownBrowserAccount} ORDER BY identity.id`)
    .bind(c.get('actor').id, await sessionDigest(c)).all<LinkedIdentity>()
  return results
}

/** Unlinks one of the account's identities, recording which provider it was at. */
route('DELETE', '/identities/:id', 'session', c =>
  removeSignInMethod(c, 'auth_identities', 'account.identity_unlinked', auditDetailSql<'account.identity_unlinked'>({ provider: providerName('method') })))
