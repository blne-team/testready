import { Hono } from 'hono'
import { agentLimits, newId, type AgentAccess, type AgentConnection, dayMs } from '@testready/shared'
import { hostedRoute } from '../platform/authorization'
import type { App, RequestContext } from '../platform/http'
import { sessionToken } from '../platform/identity'
import { activeSession, liveAccount } from '../platform/access-sql'
import { digest } from '../platform/digest'
import { idParam, notFound } from '../platform/request'
import { randomToken } from '../platform/oidc'

/** The browser session `?1` of a live account, which manages the account's agents; agents cannot manage agents. */
const browserSession = `SELECT session.user_id FROM sessions session WHERE session.token_digest = ?1 AND session.agent_id IS NULL
  AND ${liveAccount('session.user_id', '1', '?1')}`
/** The live agent sessions of account `account`. */
const liveAgents = (account: string) => `FROM sessions agent WHERE agent.user_id = ${account} AND agent.agent_id IS NOT NULL
  AND ${activeSession('agent')}`
/** What the audit log records about agent session `agent`. */
const agentDetail = (agent: string) => `json_object('clientName', ${agent}.agent_client_name, 'redirectHost', ${agent}.agent_redirect_host,
  'access', ${agent}.agent_access)`

/**
 * The agents an account connected through the MCP server. Each connection is the agent's own session, created when the
 * account approves it, so whatever ends the session, from expiry to suspending the account, ends the connection too.
 */
export class AgentConnections {
  constructor(private readonly db: D1Database) {}

  /**
   * Connects an agent for the account signed in with browser session `browserToken`: creates the session the agent acts
   * in and returns its token, or null when the browser session is no longer live or the account has as many agents as it
   * may.
   */
  async connect(browserToken: string, client: { name: string; redirectHost: string }, access: AgentAccess) {
    const agentId = newId()
    const token = randomToken()
    const now = Date.now()
    const [account, tokenDigest] = await Promise.all([digest(browserToken), digest(token)])
    const [connected] = await this.db.batch<{ user_id: string }>([
      this.db.prepare(`INSERT INTO sessions (token_digest, user_id, expires_at, agent_id, agent_client_name, agent_redirect_host, agent_access, agent_created_at)
        SELECT ?2, user_id, ?3, ?4, ?5, ?6, ?7, ?8 FROM (${browserSession}) browser
        WHERE (SELECT COUNT(*) ${liveAgents('browser.user_id')}) < ?9
        RETURNING user_id`)
        .bind(account, tokenDigest, now + agentLimits.sessionDays * dayMs, agentId, client.name, client.redirectHost, access, now, agentLimits.connections),
      this.db.prepare(`INSERT INTO manager_audit (actor_id, action, target_id, detail, created_at)
        SELECT agent.user_id, 'agent.connected', agent.agent_id, ${agentDetail('agent')}, ?2 FROM sessions agent WHERE agent.agent_id = ?1`)
        .bind(agentId, now),
    ])
    const userId = connected!.results[0]?.user_id
    return userId ? { agentId, userId, token } : null
  }

  /** The agents connected to the account of browser session `browserToken`, newest first. */
  async list(browserToken: string): Promise<AgentConnection[]> {
    const { results } = await this.db.prepare(`SELECT agent.agent_id AS id, agent.agent_client_name AS clientName,
        agent.agent_redirect_host AS redirectHost, agent.agent_access AS access, agent.agent_created_at AS createdAt
      ${liveAgents(`(${browserSession})`)} ORDER BY agent.agent_id DESC`).bind(await digest(browserToken)).all<AgentConnection>()
    return results
  }

  /** Disconnects one of the account's agents, ending its session; returns the account's id when it did. */
  async disconnect(browserToken: string, agentId: string) {
    const account = `(${browserSession})`
    const [, removed] = await this.db.batch<{ user_id: string }>([
      this.db.prepare(`INSERT INTO manager_audit (actor_id, action, target_id, detail, created_at)
        SELECT agent.user_id, 'agent.disconnected', agent.agent_id, ${agentDetail('agent')}, ?3
        FROM sessions agent WHERE agent.agent_id = ?2 AND agent.user_id = ${account}`).bind(await digest(browserToken), agentId, Date.now()),
      this.db.prepare(`DELETE FROM sessions WHERE agent_id = ?2 AND user_id = ${account} RETURNING user_id`)
        .bind(await digest(browserToken), agentId),
    ])
    return removed!.results[0]?.user_id ?? null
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
  const userId = await new AgentConnections(c.env.DB).disconnect(sessionToken(c), id)
  if (!userId) return notFound(c)
  await revokeGrants(c, userId, id)
  return c.body(null, 204)
})
