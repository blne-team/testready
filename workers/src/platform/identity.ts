import { accountPermissions, learnerPermissions, newId, type AccountPermission, type AgentAccess, type HostedAccount } from '@testready/shared'
import { getCookie } from 'hono/cookie'
import type { RequestContext } from './http'
import { AGENT_SESSION_HEADER } from './agent-endpoints'
import { digest } from './digest'
import { collectionDelegations, grantColumns, groupDelegations, managerGrants } from './staff-grants'
import { activeAccount, activeSession, learningGrantRows } from './access-sql'
import { traceRetentionDays } from './trace-retention'

export const LOGIN_TTL = 10 * 60
export const SESSION_TTL = 8 * 60 * 60
export const LOGIN_COOKIE = '__Host-testready_login'
export const SESSION_COOKIE = '__Host-testready_session'

/** The session a request acts in: a browser's session cookie, or the session of an agent the account connected. */
export function sessionToken(c: RequestContext) {
  return getCookie(c, SESSION_COOKIE) ?? c.req.header(AGENT_SESSION_HEADER) ?? ''
}

/** The digest of the request's session token, as sessions are stored and SQL access predicates bind them. */
export const sessionDigest = (c: RequestContext) => digest(sessionToken(c))

/** Whether the request acts in an agent's session; an agent session is valid only from the MCP server's own requests. */
export const agentSession = (c: RequestContext) => getCookie(c, SESSION_COOKIE) === undefined && c.req.header(AGENT_SESSION_HEADER) !== undefined
/** How long a practice command's receipt answers a retried request with the same mutation ID. */
const MUTATION_RECEIPT_TTL = 7 * 24 * 60 * 60

interface Challenge {
  nonce: string
  verifier: string
}

type SessionRow = Pick<HostedAccount, 'id' | 'email' | 'role' | 'expiresAt'> & {
  saveAiConversations: number
  aiTraceRetentionDays: number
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
    const userId = newId()
    const tokenDigest = await digest(sessionToken)
    const now = Date.now()
    const [, , , issued] = await this.db.batch([
      this.db.prepare(`
        INSERT INTO users (id)
        SELECT ? WHERE NOT EXISTS (SELECT 1 FROM auth_identities WHERE issuer = ? AND subject = ?)
      `).bind(userId, issuer, subject),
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

  /**
   * The signed-in account of session `token`, which must be a browser's session or, when `agent`, an agent's; an agent's
   * account carries the access the person granted it.
   */
  async actor(token: string, agent = false) {
    const row = await this.db.prepare(`
      SELECT u.id, u.email, u.role, s.expires_at AS expiresAt, u.save_ai_conversations AS saveAiConversations,
        s.agent_access AS agentAccess,
        ${traceRetentionDays} AS aiTraceRetentionDays,
        ${grantColumns.global('u.id')} AS globalGrants, ${grantColumns.groups('u.id')} AS scopedGrants,
        ${grantColumns.collections('u.id')} AS collectionGrants,
        (SELECT json_group_array(DISTINCT permission) FROM (${learningGrantRows('u.id')})) AS learningGrants
      FROM sessions s JOIN users u ON u.id = s.user_id
      WHERE s.token_digest = ? AND ${activeSession('s')} AND ${activeAccount('u')} AND (s.agent_id IS NOT NULL) = ?
    `).bind(await digest(token), Number(agent)).first<SessionRow & { agentAccess: AgentAccess | null }>()
    return row && { ...this.account(row), agentAccess: row.agentAccess }
  }

  private account(row: SessionRow): Omit<HostedAccount, 'aiCapabilities'> {
    const { id, email, role, expiresAt } = row
    const preferences = { saveAiConversations: row.saveAiConversations === 1 }
    const { aiTraceRetentionDays } = row
    if (role === 'owner') return { id, email, role, expiresAt, preferences, aiTraceRetentionDays, permissions: [...accountPermissions] }
    const learning: readonly AccountPermission[] = JSON.parse(row.learningGrants)
    const permissions: AccountPermission[] = [...learnerPermissions.filter(permission => learning.includes(permission)), ...managerGrants(role, row.globalGrants)]
    const scoped = groupDelegations(role, row.scopedGrants)
    const collections = collectionDelegations(role, row.collectionGrants)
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
