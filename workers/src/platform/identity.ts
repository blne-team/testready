import { accountPermissions, aiTraceRetentionLimits, learnerPermissions, type AccountPermission, type HostedAccount } from '@testready/shared'
import { digest } from './digest'
import { collectionDelegations, globalManagementGrants, groupDelegations } from './staff-grants'
import { activeAccount, activeSession, learningGrantRows } from './access-sql'

export const LOGIN_TTL = 10 * 60
export const SESSION_TTL = 8 * 60 * 60
export const LOGIN_COOKIE = '__Host-testready_login'
export const SESSION_COOKIE = '__Host-testready_session'
/** How long a practice command's receipt answers a retried request with the same mutation ID. */
const MUTATION_RECEIPT_TTL = 7 * 24 * 60 * 60

interface Challenge {
  nonce: string
  verifier: string
}

type SessionRow = Pick<HostedAccount, 'id' | 'email' | 'role' | 'expiresAt'> & {
  saveAiConversations: number
  aiTraceRetentionDays: number | null
  learningGrants: string
  globalGrants: string
  scopedGrants: string
  collectionGrants: string
}

export class IdentityRepository {
  constructor(private readonly db: D1Database) {}

  async beginLogin(state: string, browser: string, challenge: Challenge) {
    const [stateDigest, browserDigest] = await Promise.all([digest(state), digest(browser)])
    await this.db.prepare(`
      INSERT INTO login_challenges (state_digest, browser_digest, nonce, verifier, expires_at)
      VALUES (?, ?, ?, ?, ?)
    `).bind(stateDigest, browserDigest, challenge.nonce, challenge.verifier, Date.now() + LOGIN_TTL * 1000).run()
  }

  async consumeLogin(state: string, browser: string) {
    const [stateDigest, browserDigest] = await Promise.all([digest(state), digest(browser)])
    return this.db.prepare(`
      DELETE FROM login_challenges
      WHERE state_digest = ? AND browser_digest = ? AND expires_at > ?
      RETURNING nonce, verifier
    `).bind(stateDigest, browserDigest, Date.now()).first<Challenge>()
  }

  async signIn(issuer: string, subject: string, email: string | null, sessionToken: string) {
    const userId = crypto.randomUUID()
    const tokenDigest = await digest(sessionToken)
    const now = Date.now()
    const [, , , issued] = await this.db.batch([
      this.db.prepare(`
        INSERT INTO users (id, created_at)
        SELECT ?, ? WHERE NOT EXISTS (SELECT 1 FROM auth_identities WHERE issuer = ? AND subject = ?)
      `).bind(userId, now, issuer, subject),
      this.db.prepare(`
        INSERT INTO auth_identities (issuer, subject, user_id)
        SELECT ?, ?, id FROM users WHERE id = ?
      `).bind(issuer, subject, userId),
      this.db.prepare(`
        UPDATE users SET email = ? WHERE disabled_at IS NULL AND id IN (SELECT user_id FROM auth_identities WHERE issuer = ? AND subject = ?)
      `).bind(email, issuer, subject),
      this.db.prepare(`
        INSERT INTO sessions (token_digest, user_id, expires_at)
        SELECT ?, u.id, ? FROM auth_identities i JOIN users u ON u.id = i.user_id
        WHERE i.issuer = ? AND i.subject = ? AND u.disabled_at IS NULL
      `).bind(tokenDigest, now + SESSION_TTL * 1000, issuer, subject),
    ])
    return issued.meta.changes === 1
  }

  async actor(token: string) {
    const row = await this.db.prepare(`
      SELECT u.id, u.email, u.role, s.expires_at AS expiresAt, u.save_ai_conversations AS saveAiConversations,
        (SELECT retention_days FROM ai_trace_settings WHERE id = 1) AS aiTraceRetentionDays,
        (SELECT json_group_array(permission) FROM management_grants WHERE user_id = u.id AND group_id IS NULL) AS globalGrants,
        (SELECT json_group_array(json_object('groupId', group_id, 'permission', permission))
          FROM management_grants WHERE user_id = u.id AND group_id IS NOT NULL) AS scopedGrants,
        (SELECT json_group_array(json_object('collectionId', collection_id, 'permission', permission))
          FROM collection_management_grants WHERE user_id = u.id) AS collectionGrants,
        (SELECT json_group_array(DISTINCT permission) FROM (${learningGrantRows('u.id')})) AS learningGrants
      FROM sessions s JOIN users u ON u.id = s.user_id
      WHERE s.token_digest = ? AND ${activeSession('s')} AND ${activeAccount('u')}
    `).bind(await digest(token)).first<SessionRow>()
    if (!row) return null
    const { id, email, role, expiresAt } = row
    const preferences = { saveAiConversations: row.saveAiConversations === 1 }
    const aiTraceRetentionDays = row.aiTraceRetentionDays ?? aiTraceRetentionLimits.defaultDays
    if (role === 'owner') return { id, email, role, expiresAt, preferences, aiTraceRetentionDays, permissions: [...accountPermissions] }
    const learning: readonly AccountPermission[] = JSON.parse(row.learningGrants)
    const permissions: AccountPermission[] = learnerPermissions.filter(permission => learning.includes(permission))
    const scoped = role === 'manager' ? groupDelegations(JSON.parse(row.scopedGrants)) : []
    const collections = role === 'manager' ? collectionDelegations(JSON.parse(row.collectionGrants)) : []
    if (role === 'manager') permissions.push(...globalManagementGrants(JSON.parse(row.globalGrants)))
    return { id, email, role, expiresAt, preferences, aiTraceRetentionDays, permissions, ...(scoped.length ? { groupDelegations: scoped } : {}),
      ...(collections.length ? { collectionDelegations: collections } : {}) }
  }

  async revoke(token: string) {
    await this.db.prepare('DELETE FROM sessions WHERE token_digest = ?').bind(await digest(token)).run()
  }

  async cleanup() {
    const now = Date.now()
    const receiptCutoff = now - MUTATION_RECEIPT_TTL * 1000
    await this.db.batch([
      this.db.prepare('DELETE FROM login_challenges WHERE expires_at <= ?').bind(now),
      this.db.prepare('DELETE FROM sessions WHERE expires_at <= ?').bind(now),
      this.db.prepare('DELETE FROM attempt_mutations WHERE created_at <= ?').bind(receiptCutoff),
    ])
  }
}
