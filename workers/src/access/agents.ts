import { agentLimits, dayMs, newId, type AgentAccess, type AgentConnection } from '@testready/shared'
import { sqlNow } from '../platform/access-sql'
import { AuditSql } from '../platform/audit'
import { digest, randomToken } from '../platform/digest'
import { organizationAudit } from './audit'
import { actingMember } from './rule'
import { browserAccount } from './sessions'

/** The role a connection holds for each level of access, at the organization and in its person's own space (design/platform/access.md, Agents). */
const roles = { 'learning:read': 'agent-reader', 'learning:author': 'agent-author' } as const satisfies Record<AgentAccess, string>
/** SQL for the level of access agent `agent` (a row alias) was given. */
const accessOf = (agent: string) => `CASE WHEN EXISTS (SELECT 1 FROM role_assignments given WHERE given.organization_id = ${agent}.organization_id
  AND given.principal_id = ${agent}.id AND given.role_id = '${roles['learning:author']}') THEN 'learning:author' ELSE 'learning:read' END`
/** The agents of account `account` (a SQL expression) whose sessions are live, in every organization. */
const liveAgents = (account: string) => `FROM agent_connections agent JOIN sessions held ON held.token_digest = agent.session_digest AND held.expires_at > ${sqlNow}
  WHERE held.account_id = ${account}`

/** Where a connected agent works, and what its person allowed it. */
interface ActingAgent { organization: string; slug: string; access: AgentAccess }

/**
 * The agents people connect through the MCP server. A connection belongs to one organization: a resource under its
 * person's space with a role of its own, acting in its own session. Whatever ends the session, or the connection, ends
 * both. `session` is the digest of the person's browser session throughout; no agent manages agents.
 */
export class AgentConnections {
  constructor(private readonly db: D1Database) {}

  /** The organizations the person may connect an agent to: those they are an active member of, by name. */
  async places(session: string) {
    const { results } = await this.db.prepare(`SELECT place.id, place.name FROM memberships member JOIN organizations place ON place.id = member.organization_id AND place.status = 'active'
      WHERE member.account_id = ${browserAccount('?1')} AND member.status = 'active' ORDER BY place.name COLLATE NOCASE, place.id`).bind(session).all<{ id: string; name: string }>()
    return results
  }

  /** Why the person cannot connect another agent to `organization` now: they are not its member, or have as many agents as they may; null when they can. */
  async refusal(organization: string, session: string) {
    const row = (await this.db.prepare(`SELECT ${actingMember} IS NOT NULL AS member, (SELECT COUNT(*) ${liveAgents(browserAccount('?2'))}) AS agents`)
      .bind(organization, session).first<{ member: number; agents: number }>())!
    return !row.member ? 'not_found' : row.agents >= agentLimits.connections ? 'limit' : null
  }

  /**
   * Connects an agent to `organization` with its role there, and answers the token of the session it acts in; null when
   * the person's session or membership ended, or they have as many agents as they may.
   */
  async connect(organization: string, session: string, client: { name: string; redirectHost: string }, access: AgentAccess) {
    const [agentId, token, now] = [newId(), randomToken(), Date.now()]
    const acting = await digest(token)
    const run = (sql: string, ...args: unknown[]) => this.db.prepare(sql).bind(organization, ...args)
    const [started] = await this.db.batch([
      run(`INSERT INTO sessions (token_digest, account_id, expires_at, agent) SELECT ?3, member.account_id, ?4, 1 FROM memberships member
        WHERE member.organization_id = ?1 AND member.id = ${actingMember} AND member.account_id = ${browserAccount('?2')}
          AND (SELECT COUNT(*) ${liveAgents('member.account_id')}) < ?5 RETURNING token_digest`, session, acting, now + agentLimits.sessionDays * dayMs, agentLimits.connections),
      run(`INSERT INTO resources (organization_id, id, kind, parent_id) SELECT ?1, ?3, 'agent', ${actingMember} WHERE changes() = 1`, session, agentId),
      run(`INSERT INTO agent_connections (organization_id, id, member_id, session_digest, client_name, redirect_host, created_at)
        SELECT organization_id, id, parent_id, ?3, ?4, ?5, ?6 FROM resources WHERE organization_id = ?1 AND id = ?2`, agentId, acting, client.name, client.redirectHost, now),
      run(`INSERT INTO role_assignments (organization_id, principal_id, scope_id, role_id, created_at)
        SELECT agent.organization_id, agent.id, place.value, ?3, ?4 FROM agent_connections agent, json_each(json_array(agent.organization_id, agent.member_id)) place
        WHERE agent.organization_id = ?1 AND agent.id = ?2`, agentId, roles[access], now),
      organizationAudit(this.db, { organization, session }, { action: 'agent.connected', target: agentId, detail: { clientName: client.name, redirectHost: client.redirectHost, access } }),
    ])
    return started!.results.length ? { agentId, token } : null
  }

  /** The person's agents in every organization, newest first. */
  async list(session: string): Promise<AgentConnection[]> {
    const { results } = await this.db.prepare(`SELECT agent.id, agent.client_name AS clientName, agent.redirect_host AS redirectHost, agent.created_at AS createdAt, ${accessOf('agent')} AS access,
        (SELECT json_object('id', place.id, 'name', place.name) FROM organizations place WHERE place.id = agent.organization_id) AS organization
      ${liveAgents(browserAccount('?1'))} ORDER BY agent.id DESC`).bind(session).all<Omit<AgentConnection, 'organization'> & { organization: string }>()
    return results.map(({ organization, ...agent }) => ({ ...agent, organization: JSON.parse(organization) }))
  }

  /** Disconnects the person's agent `id` in `organization`, also where they are suspended; whether it did. */
  async disconnect(organization: string, session: string, id: string) {
    const own = `agent.organization_id = ?1 AND agent.id = ?3 AND EXISTS (SELECT 1 FROM memberships own WHERE own.organization_id = ?1 AND own.id = agent.member_id AND own.account_id = ${browserAccount('?2')})`
    const actor = await this.db.prepare(`SELECT agent.member_id FROM agent_connections agent WHERE ${own}`).bind(organization, session, id).first<string>('member_id')
    if (!actor) return false
    const [, removed] = await this.db.batch([
      // Recorded before the delete, which takes what the entry says of the agent.
      organizationAudit(this.db, { organization, session }, {
        action: 'agent.disconnected', target: id, actor,
        detail: new AuditSql(`json_object('clientName', agent.client_name, 'redirectHost', agent.redirect_host, 'access', ${accessOf('agent')})`),
      }, { from: 'agent_connections agent', sql: own, args: [id] }),
      this.db.prepare("DELETE FROM resources WHERE organization_id = ? AND id = ? AND kind = 'agent' AND changes() = 1 RETURNING id").bind(organization, id),
    ])
    return removed!.results.length > 0
  }

  /** The agent whose session has the digest `session`, while its person is an active member of its organization; null once it ended. */
  acting(session: string) {
    return this.db.prepare(`SELECT place.id AS organization, place.slug, ${accessOf('agent')} AS access FROM sessions live
      JOIN accounts account ON account.id = live.account_id AND account.status = 'active' JOIN agent_connections agent ON agent.session_digest = live.token_digest
      JOIN memberships member ON member.organization_id = agent.organization_id AND member.id = agent.member_id AND member.status = 'active'
      JOIN organizations place ON place.id = agent.organization_id AND place.status = 'active'
      WHERE live.token_digest = ? AND live.agent = 1 AND live.expires_at > ${sqlNow}`).bind(session).first<ActingAgent>()
  }
}
