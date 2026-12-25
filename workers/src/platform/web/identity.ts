import { secondMs, sessionLimits } from '@testready/shared'
import { getCookie, setCookie } from 'hono/cookie'
import type { RequestContext } from './http'
import { AGENT_SESSION_HEADER } from './agent-endpoints'
import { digest } from '../crypto/digest'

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
  setCookie(c, SESSION_COOKIE, token, { ...sessionCookie, maxAge: sessionLimits.browserMs / secondMs })
}

export class IdentityRepository {
  constructor(private readonly db: D1Database) {}

  async revoke(token: string) {
    await this.db.prepare('DELETE FROM sessions WHERE token_digest = ?').bind(await digest(token)).run()
  }

  /** Removes expired links, ceremonies and sessions. An agent whose session expired goes first, and takes its session with it. */
  async cleanup() {
    const now = Date.now()
    await this.db.batch([
      ...['login_challenges', 'invitation_links', 'recovery_links', 'provider_sign_ins'].map(table => this.db.prepare(`DELETE FROM ${table} WHERE expires_at <= ?`).bind(now)),
      this.db.prepare(`DELETE FROM resources WHERE (organization_id, id) IN (SELECT agent.organization_id, agent.id FROM agent_connections agent
        JOIN sessions ended ON ended.token_digest = agent.session_digest WHERE ended.expires_at <= ?)`).bind(now),
      this.db.prepare('DELETE FROM sessions WHERE expires_at <= ? AND agent = 0').bind(now),
    ])
  }
}
