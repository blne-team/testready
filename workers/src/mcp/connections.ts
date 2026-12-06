import { Hono } from 'hono'
import { agentLimits, newId, type AgentAccess, type AgentConnection, dayMs } from '@testready/shared'
import { hostedRoute } from '../platform/authorization'
import type { App, RequestContext } from '../platform/http'
import { sessionToken } from '../platform/identity'
import { activeSession, browserAccount } from '../platform/access-sql'
import { auditDetailSql, auditStatement } from '../platform/audit'
import { digest } from '../platform/digest'
import { idParam, notFound } from '../platform/request'
import { randomToken } from '../platform/oidc'

/** The live agent sessions of account `account`. */
const liveAgents = (account: string) => `FROM sessions agent WHERE agent.user_id = ${account} AND agent.agent_id IS NOT NULL
  AND ${activeSession('agent')}`

/**
 * The agents an account connected through the MCP server, managed from a browser session of the account (`?1` binds its
 * digest); agents cannot manage agents. Each connection is the agent's own session, created when the account approves it,
 * so whatever ends the session, from expiry to suspending the account, ends the connection too.
 */
export class AgentConnections {
  constructor(private readonly db: D1Database) {}

  /**
   * Why browser session `browserToken` cannot connect another agent now: `signed_out` when the session is no longer live,
   * `limit` when its account has as many agents as it may; null when it can.
   */
  async refusal(browserToken: string) {
    const row = await this.db.prepare(`SELECT (SELECT COUNT(*) ${liveAgents('browser.id')}) AS agents
      FROM users browser WHERE browser.id = ${browserAccount('?1')}`).bind(await digest(browserToken)).first<{ agents: number }>()
    return !row ? 'signed_out' : row.agents >= agentLimits.connections ? 'limit' : null
  }

  /**
   * Connects an agent for `account`, signed in with browser session `browserToken`: creates the session the agent acts in
   * and returns its token, or null when the browser session is no longer live or the account has as many agents as it may.
   */
  async connect(account: string, browserToken: string, client: { name: string; redirectHost: string }, access: AgentAccess) {
    const agentId = newId()
    const token = randomToken()
    const now = Date.now()
    const [session, tokenDigest] = await Promise.all([digest(browserToken), digest(token)])
    const [connected] = await this.db.batch([
      this.db.prepare(`INSERT INTO sessions (token_digest, user_id, expires_at, agent_id, agent_client_name, agent_redirect_host, agent_access, agent_created_at)
        SELECT ?2, id, ?3, ?4, ?5, ?6, ?7, ?8 FROM users browser WHERE browser.id = ?10 AND browser.id = ${browserAccount('?1')}
          AND (SELECT COUNT(*) ${liveAgents('browser.id')}) < ?9`)
        .bind(session, tokenDigest, now + agentLimits.sessionDays * dayMs, agentId, client.name, client.redirectHost, access, now, agentLimits.connections, account),
      auditStatement(this.db, { actor: account, session, action: 'agent.connected', target: agentId,
        detail: { clientName: client.name, redirectHost: client.redirectHost, access } }),
    ])
    return connected!.meta.changes === 1 ? { agentId, token } : null
  }

  /** The agents connected to the account of browser session `browserToken`, newest first. */
  async list(browserToken: string): Promise<AgentConnection[]> {
    const { results } = await this.db.prepare(`SELECT agent.agent_id AS id, agent.agent_client_name AS clientName,
        agent.agent_redirect_host AS redirectHost, agent.agent_access AS access, agent.agent_created_at AS createdAt
      ${liveAgents(browserAccount('?1'))} ORDER BY agent.agent_id DESC`).bind(await digest(browserToken)).all<AgentConnection>()
    return results
  }

  /** Disconnects agent `agentId` of `account`, signed in with browser session `browserToken`, ending its session; whether it did. */
  async disconnect(account: string, browserToken: string, agentId: string) {
    const session = await digest(browserToken)
    const [, removed] = await this.db.batch([
      // Recorded before the delete, which removes what the entry keeps of the agent.
      auditStatement(this.db, { actor: account, session, action: 'agent.disconnected', target: agentId,
        detail: auditDetailSql<'agent.disconnected'>({ clientName: 'agent.agent_client_name', redirectHost: 'agent.agent_redirect_host', access: 'agent.agent_access' }) },
      { from: 'sessions agent', sql: `agent.agent_id = ?2 AND agent.user_id = ?3 AND agent.user_id = ${browserAccount('?1')}`, args: [session, agentId, account] }),
      this.db.prepare('DELETE FROM sessions WHERE agent_id = ?1 AND user_id = ?2 AND changes() = 1').bind(agentId, account),
    ])
    return removed!.meta.changes === 1
  }
}

/** Revokes the OAuth grants the library holds for agent `agentId` of account `userId`, ending its tokens at the door. */
async function revokeGrants(c: RequestContext, userId: string, agentId: string) {
  const oauth = c.env.OAUTH_PROVIDER
  let cursor: string | undefined
  do {
    const page = await oauth.listUserGrants(userId, { cursor })
    for (const grant of page.items) if (grant.metadata?.agentId === agentId) await oauth.revokeGrant(grant.id, userId)
    cursor = page.cursor
  } while (cursor)
}

/** The account's connected agents, listed and disconnected from Settings in a browser. */
export const agentConnectionRoutes = new Hono<App>()
const route = hostedRoute(agentConnectionRoutes)

route('GET', '/', 'session', async c => c.json({ agents: await new AgentConnections(c.env.DB).list(sessionToken(c)) }))

route('DELETE', '/:id', 'session', async c => {
  const id = idParam(c, 'id')
  const account = c.get('actor').id
  if (!await new AgentConnections(c.env.DB).disconnect(account, sessionToken(c), id)) return notFound(c)
  await revokeGrants(c, account, id)
  return c.body(null, 204)
})
