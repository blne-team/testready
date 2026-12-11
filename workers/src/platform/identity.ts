import { accountPermissions, learnerPermissions, type AccountPermission, type AgentAccess, type HostedAccount } from '@testready/shared'
import { getCookie, setCookie } from 'hono/cookie'
import type { RequestContext } from './http'
import { AGENT_SESSION_HEADER } from './agent-endpoints'
import { digest } from './digest'
import { collectionDelegations, grantColumns, groupDelegations, managerGrants } from './staff-grants'
import { activeAccount, activeSession, browserSession, learningGrantRows } from './access-sql'
import { traceRetentionDays } from './trace-retention'

export const LOGIN_TTL = 10 * 60
const SESSION_TTL = 8 * 60 * 60
export const SESSION_COOKIE = '__Host-testready_session'
export const sessionCookie = { secure: true, httpOnly: true, sameSite: 'Lax', path: '/' } as const

/** The session a request acts in: a browser's session cookie, or the session of an agent the account connected. */
export function sessionToken(c: RequestContext) {
  return getCookie(c, SESSION_COOKIE) ?? c.req.header(AGENT_SESSION_HEADER) ?? ''
}

/** The digest of the request's session token, as sessions are stored and SQL access predicates bind them. */
export const sessionDigest = (c: RequestContext) => digest(sessionToken(c))

/** Whether the request acts in an agent's session; an agent session is valid only from the MCP server's own requests. */
export const agentSession = (c: RequestContext) => getCookie(c, SESSION_COOKIE) === undefined && c.req.header(AGENT_SESSION_HEADER) !== undefined

/** Hands the browser session `token`, which its sign-in batch started, ending the session the browser had before. */
export async function startSession(c: RequestContext, token: string) {
  const previous = getCookie(c, SESSION_COOKIE)
  if (previous) await new IdentityRepository(c.env.DB).revoke(previous)
  setCookie(c, SESSION_COOKIE, token, { ...sessionCookie, maxAge: SESSION_TTL })
}

type SessionRow = Pick<HostedAccount, 'id' | 'name' | 'email' | 'role' | 'expiresAt'> & {
  saveAiConversations: number
  aiTraceRetentionDays: number
  learningGrants: string
  globalGrants: string
  scopedGrants: string
  collectionGrants: string
}

export class IdentityRepository {
  constructor(private readonly db: D1Database) {}

  /**
   * The statement that starts browser session `token` for account `account` while the account is active and `condition`
   * holds (both SQL over the `?` arguments in `args`), to run in the batch that signs the person in.
   */
  async sessionStatement(token: string, account: string, args: readonly unknown[], condition = '1') {
    return this.db.prepare(`
      INSERT INTO sessions (token_digest, user_id, expires_at)
      SELECT ?, u.id, ? FROM users u WHERE u.id = ${account} AND ${activeAccount('u')} AND ${condition}
    `).bind(await digest(token), Date.now() + SESSION_TTL * 1000, ...args)
  }

  /**
   * The signed-in account of session `token`, which must be a browser's session or, when `agent`, an agent's; an agent's
   * account carries the access the person granted it.
   */
  async actor(token: string, agent = false) {
    const row = await this.db.prepare(`
      SELECT u.id, u.name, u.email, u.role, s.expires_at AS expiresAt, u.save_ai_conversations AS saveAiConversations,
        s.agent_access AS agentAccess,
        ${traceRetentionDays} AS aiTraceRetentionDays,
        ${grantColumns.global('u.id')} AS globalGrants, ${grantColumns.groups('u.id')} AS scopedGrants,
        ${grantColumns.collections('u.id')} AS collectionGrants,
        (SELECT json_group_array(DISTINCT permission) FROM (${learningGrantRows('u.id')})) AS learningGrants
      FROM sessions s JOIN users u ON u.id = s.user_id
      WHERE s.token_digest = ? AND ${activeSession('s')} AND ${activeAccount('u')} AND ${agent ? 'NOT ' : ''}${browserSession('s')}
    `).bind(await digest(token)).first<SessionRow & { agentAccess: AgentAccess | null }>()
    return row && { ...this.account(row), agentAccess: row.agentAccess }
  }

  private account(row: SessionRow): Omit<HostedAccount, 'aiCapabilities'> {
    const { id, name, email, role, expiresAt } = row
    const preferences = { saveAiConversations: row.saveAiConversations === 1 }
    const { aiTraceRetentionDays } = row
    if (role === 'owner') return { id, name, email, role, expiresAt, preferences, aiTraceRetentionDays, permissions: [...accountPermissions] }
    const learning: readonly AccountPermission[] = JSON.parse(row.learningGrants)
    const permissions: AccountPermission[] = [...learnerPermissions.filter(permission => learning.includes(permission)), ...managerGrants(role, row.globalGrants)]
    const scoped = groupDelegations(role, row.scopedGrants)
    const collections = collectionDelegations(role, row.collectionGrants)
    return { id, name, email, role, expiresAt, preferences, aiTraceRetentionDays, permissions, ...(scoped.length ? { groupDelegations: scoped } : {}),
      ...(collections.length ? { collectionDelegations: collections } : {}) }
  }

  async revoke(token: string) {
    await this.db.prepare('DELETE FROM sessions WHERE token_digest = ?').bind(await digest(token)).run()
  }

  async cleanup() {
    const now = Date.now()
    await this.db.batch([
      this.db.prepare('DELETE FROM login_challenges WHERE expires_at <= ?').bind(now),
      this.db.prepare('DELETE FROM account_links WHERE expires_at <= ?').bind(now),
      this.db.prepare('DELETE FROM provider_sign_ins WHERE expires_at <= ?').bind(now),
      this.db.prepare('DELETE FROM sessions WHERE expires_at <= ?').bind(now),
    ])
  }
}
