import { agentLimits, dayMs, newId, pageLimits, personalRole, roleFits, type AgentConnection, type AgentPlaces, type AgentRole, type AgentRolesInput, type NamedResource, type Permission, type ResourceKind, type Role } from '@testready/shared'
import { sqlNow } from '../platform/access-sql'
import { AuditSql } from '../platform/audit'
import { digest, randomToken } from '../platform/digest'
import { pageOf } from '../platform/http'
import { sortCursorOf, type SortCursor } from '../platform/request'
import { organizationAudit } from './audit'
import { collectionOpen } from './conditions'
import { kindOf, resourceName } from './names'
import { actingMember, allowed, inPerson, knows, mayLend } from './rule'
import { browserAccount } from './sessions'

/** The agents of account `account` (a SQL expression) whose sessions are live, in every organization. */
const liveAgents = (account: string) => `FROM agent_connections agent JOIN sessions held ON held.token_digest = agent.session_digest AND held.expires_at > ${sqlNow}
  WHERE held.account_id = ${account}`

/** Where a connected agent works. */
interface ActingAgent { organization: string; slug: string }

/** SQL for the roles agent `agent` (a row alias) holds now, as `AgentRole` in JSON, or null for one that may do everything its person may. */
export const agentRoles = (agent: string) => `CASE ${agent}.unlimited WHEN 1 THEN NULL ELSE (SELECT json_group_array(json_object('scope',
    json_object('id', given.scope_id, 'kind', ${kindOf('given.scope_id', `${agent}.organization_id`)}, 'name', ${resourceName('given.scope_id', kindOf('given.scope_id', `${agent}.organization_id`), `${agent}.organization_id`)}),
    'roleId', given.role_id, 'roleName', role.name, 'expiresAt', given.expires_at) ORDER BY given.created_at, given.scope_id, given.role_id)
  FROM role_assignments given JOIN roles role ON role.id = given.role_id
  WHERE given.organization_id = ${agent}.organization_id AND given.principal_id = ${agent}.id AND (given.expires_at IS NULL OR given.expires_at > ${sqlNow})) END`
/** SQL that is true while the person may give an agent the roles of `wanted` (SQL for `AgentRolesInput` in JSON), or null: everything. */
const lendable = (wanted: string) => `(${wanted} IS NULL OR NOT EXISTS (SELECT 1 FROM json_each(${wanted}) one WHERE ${mayLend("(one.value ->> 'role')", "(one.value ->> 'scope')")} IS NOT 1
  OR (one.value ->> 'expiresAt') <= ${sqlNow}))`
/** The roles of an audit entry about agent `agent` (a row alias), read once it has them. */
const auditedRoles = (agent: string) => `(CASE ${agent}.unlimited WHEN 1 THEN NULL ELSE (SELECT json_group_array(json_object('role', given.role_id, 'roleName', role.name, 'scope', given.scope_id,
    'scopeName', ${resourceName('given.scope_id', kindOf('given.scope_id'))}, 'expiresAt', given.expires_at) ORDER BY given.scope_id, given.role_id)
  FROM role_assignments given JOIN roles role ON role.id = given.role_id WHERE given.organization_id = ?1 AND given.principal_id = ${agent}.id) END)`
const audited = (agent: string) => `'clientName', ${agent}.client_name, 'redirectHost', ${agent}.redirect_host`

/** The roles of `roles` as the SQL here reads them. */
const wantedJson = (roles: AgentRolesInput) => roles && JSON.stringify(roles)

/**
 * The agents people connect through the MCP server. A connection belongs to one organization: a resource under its
 * person's space, acting in its own session. It holds roles as people do, given by its person, or may do everything they
 * may. Whatever ends the session, or the connection, ends both. `session` is the digest of the person's browser session throughout; no agent manages agents.
 */
export class AgentConnections {
  constructor(private readonly db: D1Database) {}

  /** The organizations the person may connect an agent to, by name: those they are an active member of, where agents are let in. */
  async places(session: string) {
    const { results } = await this.db.prepare(`SELECT place.id, place.name FROM memberships member JOIN organizations place ON place.id = member.organization_id AND place.status = 'active'
      JOIN organization_settings settings ON settings.organization_id = place.id AND settings.agents = 1
      WHERE member.account_id = ${browserAccount('?1')} AND member.status = 'active' ORDER BY place.name COLLATE NOCASE, place.id`).bind(session).all<{ id: string; name: string }>()
    return results
  }

  /**
   * Why the person cannot connect another agent to `organization` now: they are not its member or it lets no agents in, they may not give one
   * these roles, or have as many agents as they may; null when they can.
   */
  async refusal(organization: string, session: string, roles: AgentRolesInput) {
    const row = (await this.db.prepare(`SELECT ${actingMember} IS NOT NULL AND (SELECT agents FROM organization_settings WHERE organization_id = ?1) = 1 AS member, ${lendable('?3')} AS lendable, (SELECT COUNT(*) ${liveAgents(browserAccount('?2'))}) AS agents`)
      .bind(organization, session, wantedJson(roles)).first<{ member: number; lendable: number; agents: number }>())!
    return !row.member || !row.lendable ? 'not_found' : row.agents >= agentLimits.connections ? 'limit' : null
  }

  /**
   * Where the person may let an agent work in `organization`, a page at a time: their own space and the whole
   * organization, then the groups they see and the courses they find or work on, by name.
   */
  async spots(organization: string, session: string, cursor: SortCursor | null): Promise<AgentPlaces> {
    const { results } = await this.db.prepare(`SELECT rank, name, kind, id FROM (
        SELECT 0 AS rank, '' AS name, 'space' AS kind, ${actingMember} AS id
        UNION ALL SELECT 1, name, 'organization', id FROM organizations WHERE id = ?1
        UNION ALL SELECT 2, name, 'group', g.id FROM groups g WHERE g.organization_id = ?1 AND ${allowed('groups.read', 'g.id')}
        UNION ALL SELECT 3, title, 'collection', c.id FROM collections c WHERE c.organization_id = ?1 AND ((${collectionOpen('c.id')} AND ${knows('c.id')}) OR ${allowed('content.read', 'c.id')})) spot
      WHERE ${inPerson} AND ${actingMember} IS NOT NULL ${cursor ? 'AND (rank, name, id) > (?3, ?4, ?5)' : ''} ORDER BY rank, name, id LIMIT ${pageLimits.agentPlaces + 1}`)
      .bind(organization, session, ...cursor ?? []).all<NamedResource & { rank: number }>()
    const { page, last } = pageOf(results, pageLimits.agentPlaces)
    return { items: page.map(({ rank: _rank, ...spot }) => spot), nextCursor: last ? sortCursorOf(last.rank, last.name, last.id) : null }
  }

  /** The roles the person may give an agent at `place`: those that do something there and that they hold in full there themself. */
  async lent(organization: string, session: string, place: string): Promise<Pick<Role, 'id' | 'name' | 'permissions'>[]> {
    const { results } = await this.db.prepare(`SELECT role.id, role.name, ${kindOf('?3')} AS kind, (SELECT json_group_array(permission) FROM role_permissions WHERE role_id = role.id) AS permissions
      FROM roles role WHERE (role.organization_id IS NULL OR role.organization_id = ?1) AND role.kind IN ('general', 'personal') AND ${mayLend('role.id', '?3')}
      ORDER BY role.organization_id IS NOT NULL, role.rowid`).bind(organization, session, place).all<{ id: string; name: string; kind: ResourceKind; permissions: string }>()
    return results.map(({ kind, permissions, ...role }) => ({ ...role, kind, permissions: JSON.parse(permissions) as Permission[] }))
      .filter(role => role.id === personalRole || roleFits(role.permissions, role.kind)).map(({ kind: _kind, ...role }) => role)
  }

  /**
   * Connects an agent to `organization` with `roles` there, and answers the token of the session it acts in; null when the
   * person's session or membership ended, they may not give it those roles, or they have as many agents as they may.
   */
  async connect(organization: string, session: string, client: { name: string; redirectHost: string }, roles: AgentRolesInput) {
    const [agentId, token, now, wanted] = [newId(), randomToken(), Date.now(), wantedJson(roles)]
    const acting = await digest(token)
    const run = (sql: string, ...args: unknown[]) => this.db.prepare(sql).bind(organization, ...args)
    const [started] = await this.db.batch([
      run(`INSERT INTO sessions (token_digest, account_id, expires_at, agent) SELECT ?3, member.account_id, ?4, 1 FROM memberships member
        WHERE member.organization_id = ?1 AND member.id = ${actingMember} AND member.account_id = ${browserAccount('?2')}
          AND (SELECT agents FROM organization_settings WHERE organization_id = ?1) = 1 AND ${lendable('?6')}
          AND (SELECT COUNT(*) ${liveAgents('member.account_id')}) < ?5 RETURNING token_digest`, session, acting, now + agentLimits.sessionDays * dayMs, agentLimits.connections, wanted),
      run(`INSERT INTO resources (organization_id, id, kind, parent_id) SELECT ?1, ?3, 'agent', ${actingMember} WHERE changes() = 1`, session, agentId),
      run(`INSERT INTO agent_connections (organization_id, id, member_id, session_digest, client_name, redirect_host, created_at, unlimited)
        SELECT organization_id, id, parent_id, ?3, ?4, ?5, ?6, ?7 FROM resources WHERE organization_id = ?1 AND id = ?2`, agentId, acting, client.name, client.redirectHost, now, Number(!roles)),
      this.givenStatement(organization, agentId, wanted, now),
      organizationAudit(this.db, { organization, session }, { action: 'agent.connected', target: agentId, detail: new AuditSql(`json_object(${audited('agent')}, 'roles', json(${auditedRoles('agent')}))`) },
        { from: 'agent_connections agent', sql: 'agent.organization_id = ?1 AND agent.id = ?3', args: [agentId] }),
    ])
    return started!.results.length ? { agentId, token } : null
  }

  /** Gives agent `id` the roles of `wanted`, while it is at `revision`, in the batch that found that it may have them. */
  private givenStatement(organization: string, id: string, wanted: string | null, now: number, revision = 0) {
    return this.db.prepare(`INSERT INTO role_assignments (organization_id, principal_id, scope_id, role_id, expires_at, created_at)
      SELECT agent.organization_id, agent.id, one.value ->> 'scope', one.value ->> 'role', one.value ->> 'expiresAt', ?3
      FROM agent_connections agent, json_each(?4) one WHERE agent.organization_id = ?1 AND agent.id = ?2 AND agent.revision = ?5`).bind(organization, id, now, wanted ?? '[]', revision)
  }

  /** The person's agents in every organization, newest first. */
  async list(session: string): Promise<AgentConnection[]> {
    const { results } = await this.db.prepare(`SELECT agent.id, agent.client_name AS clientName, agent.redirect_host AS redirectHost, agent.created_at AS createdAt, ${agentRoles('agent')} AS roles,
        (SELECT json_object('id', place.id, 'name', place.name) FROM organizations place WHERE place.id = agent.organization_id) AS organization
      ${liveAgents(browserAccount('?1'))} ORDER BY agent.id DESC`).bind(session).all<Omit<AgentConnection, 'organization' | 'roles'> & { organization: string; roles: string | null }>()
    return results.map(({ organization, roles, ...agent }) => ({ ...agent, organization: JSON.parse(organization), roles: roles === null ? null : JSON.parse(roles) as AgentRole[] }))
  }

  /** Gives the person's agent `id` in `organization` the roles of `roles` in place of those it has; whether it did. */
  async setRoles(organization: string, session: string, id: string, roles: AgentRolesInput) {
    const wanted = wantedJson(roles)
    const before = await this.db.prepare('SELECT revision FROM agent_connections WHERE organization_id = ? AND id = ?').bind(organization, id).first<number>('revision')
    if (before === null) return false
    // The first statement decides, once; the others follow it.
    const [changed] = await this.db.batch([
      this.db.prepare(`UPDATE agent_connections SET unlimited = ?5, revision = revision + 1 WHERE organization_id = ?1 AND id = ?3 AND revision = ?6 AND member_id = ${actingMember} AND ${lendable('?4')} RETURNING id`)
        .bind(organization, session, id, wanted, Number(!roles), before),
      this.db.prepare(`DELETE FROM role_assignments WHERE organization_id = ?1 AND principal_id = ?2 AND changes() = 1`).bind(organization, id),
      this.givenStatement(organization, id, wanted, Date.now(), before + 1),
      organizationAudit(this.db, { organization, session }, { action: 'agent.roles_changed', target: id, detail: new AuditSql(`json_object(${audited('agent')}, 'roles', json(${auditedRoles('agent')}))`) },
        { from: 'agent_connections agent', sql: 'agent.organization_id = ?1 AND agent.id = ?3 AND agent.revision = ?4', args: [id, before + 1] }),
    ])
    return changed!.results.length > 0
  }

  /** Disconnects the person's agent `id` in `organization`, also where they are suspended; whether it did. */
  async disconnect(organization: string, session: string, id: string) {
    const own = `EXISTS (SELECT 1 FROM memberships own WHERE own.organization_id = ?1 AND own.id = agent.member_id AND own.account_id = ${browserAccount('?2')})`
    const actor = await this.db.prepare(`SELECT agent.member_id FROM agent_connections agent WHERE agent.organization_id = ?1 AND agent.id = ?3 AND ${own}`).bind(organization, session, id).first<string>('member_id')
    return !!actor && await this.end({ organization, session }, id, { sql: own, args: [] }, actor)
  }

  /** Disconnects agent `id` while `may` (SQL over the row `agent`, its arguments from ?4) holds; whether it did. `actor` names who did where the session does not. */
  async end({ organization, session }: { organization: string; session: string }, id: string, may: { sql: string; args: unknown[] }, actor?: string) {
    const [, removed] = await this.db.batch([
      // Recorded before the delete, which takes what the entry says of the agent.
      organizationAudit(this.db, { organization, session }, { action: 'agent.disconnected', target: id, actor, detail: new AuditSql(`json_object(${audited('agent')})`) },
        { from: 'agent_connections agent', sql: `agent.organization_id = ?1 AND agent.id = ?3 AND ${may.sql}`, args: [id, ...may.args] }),
      this.db.prepare("DELETE FROM resources WHERE organization_id = ? AND id = ? AND kind = 'agent' AND changes() = 1 RETURNING id").bind(organization, id),
    ])
    return removed!.results.length > 0
  }

  /** The agent whose session has the digest `session`, while its person is an active member of its organization and that lets agents in; null once it ended. */
  acting(session: string) {
    return this.db.prepare(`SELECT place.id AS organization, place.slug FROM sessions live
      JOIN accounts account ON account.id = live.account_id AND account.status = 'active' JOIN agent_connections agent ON agent.session_digest = live.token_digest
      JOIN memberships member ON member.organization_id = agent.organization_id AND member.id = agent.member_id AND member.status = 'active'
      JOIN organizations place ON place.id = agent.organization_id AND place.status = 'active'
      JOIN organization_settings settings ON settings.organization_id = place.id AND settings.agents = 1
      WHERE live.token_digest = ? AND live.agent = 1 AND live.expires_at > ${sqlNow}`).bind(session).first<ActingAgent>()
  }
}
