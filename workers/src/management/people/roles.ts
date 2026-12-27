import {
  newId, openedKinds, pageLimits, roleFits, type Assignment, type ItemOpening, type ItemPage, type Opening, type OrganizationAuditEvent, type PlaceAccess, type Permission, type ResourceKind, type Role, type RoleInput,
} from '@testready/shared'
import { kindOf, resourceName } from '../../access/sql/names'
import { ScopedRepository } from '../../access/repository'
import { actingMember, allowed, holdersOf, inPerson, lastOwner, learnerRole, mayAdd, mayGive, staffPermission } from '../../access/sql/rule'
import { sqlNow } from '../../platform/clock'
import { AuditSql } from '../../platform/audit'
import { pageOf } from '../../platform/web/http'
import { sortCursorOf, type SortCursor } from '../../platform/web/request'
import { answeredRequests } from './requests'

type RoleRow = Omit<Role, 'builtIn' | 'permissions'> & { builtIn: number; permissions: string }
const roleFields = `role.id, role.name, role.organization_id IS NULL AS builtIn, role.revision, (SELECT json_group_array(permission) FROM role_permissions WHERE role_id = role.id) AS permissions,
  (SELECT COUNT(*) FROM role_assignments held WHERE held.role_id = role.id AND held.organization_id = ?1 AND held.principal_id NOT IN (SELECT id FROM agent_connections WHERE organization_id = ?1) AND (held.expires_at IS NULL OR held.expires_at > ${sqlNow})) AS given`
const roleOf = (row: RoleRow): Role => ({ ...row, builtIn: row.builtIn === 1, permissions: JSON.parse(row.permissions) as Permission[] })
/** The roles staff can give in this organization. */
const givable = `role.kind = 'general' AND (role.organization_id IS NULL OR role.organization_id = ?1)`
const own = (role: string) => `EXISTS (SELECT 1 FROM roles WHERE id = ${role} AND organization_id = ?1)`
/** SQL that is true while role `role` is the most of staff's work that agents may do here. */
const limitsAgents = (role: string) => `EXISTS (SELECT 1 FROM organization_settings WHERE organization_id = ?1 AND agent_role_id = ${role})`
/** SQL that is true while `principal` is an agent, whose roles are its person's to give and take. */
const agents = (principal: string) => `(${kindOf(principal)} IS 'agent')`
const nameTaken = (name: string, except: string) => `EXISTS (SELECT 1 FROM roles WHERE organization_id = ?1 AND name = ${name} COLLATE NOCASE AND id <> ${except})`
/** Everyone in the organization (`?1` itself), and the group that people who register join, may hold learner roles only: nobody chose who is among them. */
const joinedByAnyone = (principal: string) => `(${principal} = ?1 OR EXISTS (SELECT 1 FROM organization_settings WHERE organization_id = ?1 AND registration_group_id = ${principal}))`

type AssignmentRow = { principalId: string; principalKind: Assignment['principal']['kind']; principalName: string; scopeId: string; scopeKind: ResourceKind; scopeName: string; roleId: string; roleName: string; expiresAt: number | null; removable: number }
const assignmentFields = `given.principal_id AS principalId, ${kindOf('given.principal_id')} AS principalKind, ${resourceName('given.principal_id', kindOf('given.principal_id'))} AS principalName,
  given.scope_id AS scopeId, ${kindOf('given.scope_id')} AS scopeKind, ${resourceName('given.scope_id', kindOf('given.scope_id'))} AS scopeName,
  given.role_id AS roleId, role.name AS roleName, given.expires_at AS expiresAt,
  (given.principal_id = ${actingMember} OR ${mayGive('given.role_id', 'given.scope_id')}) AS removable`
const assignmentOf = (row: AssignmentRow): Assignment => ({
  principal: { id: row.principalId, kind: row.principalKind, name: row.principalName }, scope: { id: row.scopeId, kind: row.scopeKind, name: row.scopeName },
  roleId: row.roleId, roleName: row.roleName, expiresAt: row.expiresAt, removable: row.removable === 1,
})

/** Roles, who holds them where, and the record of every change to them. */
export class AccessRepository extends ScopedRepository {
  /** Every role staff can give, the platform's first. */
  async roles(): Promise<Role[]> {
    const { results } = await this.db.prepare(`SELECT ${roleFields} FROM roles role WHERE ${givable} ORDER BY role.organization_id IS NOT NULL, role.rowid`).bind(this.scope.organization).all<RoleRow>()
    return results.map(roleOf)
  }

  private async role(id: string) {
    const row = await this.db.prepare(`SELECT ${roleFields} FROM roles role WHERE ${givable} AND role.id = ?2`).bind(this.scope.organization, id).first<RoleRow>()
    return row && roleOf(row)
  }

  /** Creates a role of the organization's own. Nobody holds it yet, so what it may contain is limited when it is given. */
  async createRole({ name, permissions }: RoleInput): Promise<Role | 'name_taken' | null> {
    const id = newId()
    const [created] = await this.db.batch([
      this.prepare(`INSERT INTO roles (id, organization_id, name) SELECT ?3, ?1, ?4 WHERE ${allowed('roles.manage', '?1')} AND NOT ${nameTaken('?4', '?3')} RETURNING id`, id, name),
      this.audit({ action: 'role.created', target: id, detail: { name, permissions } }),
      this.prepare(`INSERT INTO role_permissions (role_id, permission) SELECT ?3, value FROM json_each(?4) WHERE ${own('?3')}`, id, JSON.stringify(permissions)),
    ])
    if (created!.results.length) return this.role(id)
    return await this.prepare(`SELECT ${nameTaken('?3', "''")} AS taken`, name).first<number>('taken') ? 'name_taken' : null
  }

  /**
   * Changes a role of the organization's own at the revision staff read, for everyone who holds it: so whatever it gains,
   * the staff member must hold and be able to give everywhere the role is given, and it gains no staff permission while
   * everyone, or the group that registering people join, holds it. Where the role is the most agents may do, it gains only by a person who
   * may change that setting.
   */
  async changeRole(id: string, { name, permissions }: RoleInput, revision: number): Promise<Role | 'name_taken' | null> {
    const [held, token] = [JSON.stringify(permissions), newId()]
    // This change was made, and not another that left the role at the same revision: ?3 the role and ?4 the token it wrote.
    const written = 'EXISTS (SELECT 1 FROM roles WHERE id = ?3 AND organization_id = ?1 AND write_token = ?4)'
    const gained = `SELECT value FROM json_each(?6) WHERE value NOT IN (SELECT permission FROM role_permissions WHERE role_id = ?3)`
    const [, changed] = await this.db.batch([
      this.audit({ action: 'role.changed', target: id, detail: new AuditSql(`json_object('name', ?5, 'permissions', json(?6), 'before',
          json_object('name', role.name, 'permissions', (SELECT json_group_array(permission) FROM role_permissions WHERE role_id = role.id)))`) },
      { from: 'roles role', args: [id, revision, name, held], sql: `role.id = ?3 AND role.organization_id = ?1 AND role.revision = ?4 AND ${allowed('roles.manage', '?1')} AND NOT ${nameTaken('?5', '?3')}
          AND NOT EXISTS (SELECT 1 FROM role_assignments given CROSS JOIN (${gained}) more WHERE given.organization_id = ?1 AND given.role_id = ?3
            AND (NOT ${mayAdd('more.value', 'given.scope_id')} OR (${joinedByAnyone('given.principal_id')} AND ${staffPermission('more.value')})))
          AND (NOT ${limitsAgents('?3')} OR NOT EXISTS (${gained}) OR (${inPerson} AND ${allowed('settings.write', '?1')}))` }),
      this.prepare('UPDATE roles SET name = ?4, revision = revision + 1, write_token = ?5 WHERE id = ?3 AND changes() = 1 RETURNING id', id, name, token),
      this.prepare(`DELETE FROM role_permissions WHERE role_id = ?3 AND ${written}`, id, token),
      this.prepare(`INSERT INTO role_permissions (role_id, permission) SELECT DISTINCT ?3, value FROM json_each(?5) WHERE ${written}`, id, token, held),
    ])
    if (changed!.results.length) return this.role(id)
    return await this.prepare(`SELECT ${nameTaken('?3', '?4')} AS taken`, name, id).first<number>('taken') ? 'name_taken' : null
  }

  /**
   * Deletes a role of the organization's own that no person or group holds now, and that is not the most its agents may do.
   * Agents lose it, as they do whatever their person has no more.
   */
  async deleteRole(id: string): Promise<true | 'role_in_use' | null> {
    const used = `(EXISTS (SELECT 1 FROM role_assignments given WHERE given.role_id = ?3 AND (given.expires_at IS NULL OR given.expires_at > ${sqlNow}) AND NOT ${agents('given.principal_id')}) OR ${limitsAgents('?3')})`
    const may = `${own('?3')} AND ${allowed('roles.manage', '?1')} AND NOT ${used}`
    const [, , deleted] = await this.db.batch([
      this.audit({ action: 'role.deleted', target: id, detail: new AuditSql("json_object('name', role.name)") }, { from: 'roles role', sql: `role.id = ?3 AND ${may}`, args: [id] }),
      this.prepare(`DELETE FROM role_assignments WHERE organization_id = ?1 AND role_id = ?3 AND ${may}`, id),
      this.prepare(`DELETE FROM roles WHERE id = ?3 AND ${may} RETURNING id`, id),
    ])
    if (deleted!.results.length) return true
    return await this.prepare(`SELECT ${own('?3')} AND ${used} AS used`, id).first<number>('used') ? 'role_in_use' : null
  }

  private async assignments(where: string, args: readonly unknown[], cursor: SortCursor | null): Promise<ItemPage<Assignment>> {
    const at = args.length + 3
    const { results } = await this.prepare(`SELECT ${assignmentFields} FROM role_assignments given JOIN roles role ON role.id = given.role_id AND role.kind = 'general'
      WHERE given.organization_id = ?1 AND (given.expires_at IS NULL OR given.expires_at > ${sqlNow}) AND ${where}
        AND ${cursor ? `(given.principal_id, given.scope_id, given.role_id) > (?${at}, ?${at + 1}, ?${at + 2})` : '1'}
      ORDER BY given.principal_id, given.scope_id, given.role_id LIMIT ${pageLimits.assignments + 1}`, ...args, ...cursor ?? []).all<AssignmentRow>()
    const { page, last } = pageOf(results, pageLimits.assignments)
    return { items: page.map(assignmentOf), nextCursor: last ? sortCursorOf(last.principalId, last.scopeId, last.roleId) : null }
  }

  /**
   * Who holds a role at `resource`, there or above it, and the roles the session may give there. Staff who only decide who
   * learns there see the learner roles.
   */
  async at(resource: string, cursor: SortCursor | null): Promise<PlaceAccess | null> {
    const [place, giving, held, opening, courses] = await Promise.all([
      this.prepare(`SELECT ?3 AS id, ${kindOf('?3')} AS kind, ${resourceName('?3', kindOf('?3'))} AS name`, resource).first<{ id: string; kind: ResourceKind | null; name: string }>(),
      this.prepare(`SELECT ${roleFields} FROM roles role WHERE ${givable} AND ${mayGive('role.id', '?3')} AND (role.id <> 'owner' OR ?3 = ?1) ORDER BY role.organization_id IS NOT NULL, role.rowid`, resource).all<RoleRow>(),
      this.assignedAt(resource, cursor),
      this.opening(resource),
      this.prepare(`SELECT COUNT(*) AS published, IFNULL(SUM(EXISTS (SELECT 1 FROM resources item WHERE item.organization_id = ?1 AND item.id = c.id AND item.opening = 'given')), 0) AS given
        FROM collections c WHERE c.organization_id = ?1 AND ?3 = ?1 AND c.published_at IS NOT NULL AND c.archived_at IS NULL`, resource).first<{ published: number; given: number }>(),
    ])
    const kind = place?.kind
    return kind ? { ...held, opening, courses: kind === 'organization' ? courses : null, place: { ...place, kind }, roles: giving.results.map(roleOf).filter(role => roleFits(role.permissions, kind)) } : null
  }

  /** The opening of content `item`, its own and the nearest above it; null for anything else. */
  async opening(item: string): Promise<ItemOpening | null> {
    const row = await this.prepare(`SELECT item.opening AS own, ${allowed('content.audience.write', '?3')} AS edit,
        (SELECT json_object('opening', above.opening, 'place', json_object('id', above.id, 'kind', above.kind, 'name', ${resourceName('above.id', 'above.kind')}))
          FROM resource_scopes reached JOIN resources above ON above.organization_id = ?1 AND above.id = reached.scope_id AND above.opening IS NOT NULL
          WHERE reached.organization_id = ?1 AND reached.resource_id = ?3 AND above.id <> ?3 ORDER BY reached.settled LIMIT 1) AS above
      FROM resources item WHERE item.organization_id = ?1 AND item.id = ?3 AND item.kind IN (${openedKinds.map(kind => `'${kind}'`).join(', ')})`, item)
      .first<{ own: Opening | null; edit: number; above: string | null }>()
    return row && { own: row.own, edit: row.edit === 1, above: row.above === null ? null : JSON.parse(row.above) }
  }

  /** Changes who can open `item` while it still is as `expected`; whether it did. */
  async open(item: string, opening: Opening | null, expected: Opening | null) {
    const [changed] = await this.db.batch([
      this.prepare(`UPDATE resources SET opening = ?4 WHERE organization_id = ?1 AND id = ?3 AND opening IS ?5 AND opening IS NOT ?4 AND kind IN (${openedKinds.map(kind => `'${kind}'`).join(', ')})
        AND ${allowed('content.audience.write', '?3')} RETURNING id`, item, opening, expected),
      this.audit({ action: 'access.opening_changed', target: item, detail: { before: expected, opening } }, { from: 'resources item', sql: 'item.organization_id = ?1 AND item.id = ?3 AND changes() > 0', args: [item] }),
    ])
    return changed!.results.length > 0
  }

  private assignedAt(resource: string, cursor: SortCursor | null) {
    // An agent reaches no more than its person, who is listed.
    return this.assignments(`given.scope_id IN (SELECT scope_id FROM resource_scopes WHERE organization_id = ?1 AND resource_id = ?3) AND NOT ${agents('given.principal_id')}
      AND (${allowed('access.read', '?3')} OR (${allowed('content.audience.write', '?3')} AND ${learnerRole('given.role_id')}))`, [resource], cursor)
  }

  /** Every role member `member` holds and where, through whom: their own, their groups', and everyone's. */
  of(member: string, cursor: SortCursor | null) {
    return this.assignments(`given.principal_id IN (${holdersOf('?3')} UNION ALL SELECT ?1) AND EXISTS (SELECT 1 FROM memberships WHERE organization_id = ?1 AND id = ?3)
      AND (?3 = ${actingMember} OR ${allowed('access.read', '?1')})`, [member], cursor)
  }

  /** The roles given to `holder`, a group or everyone (the organization itself), and where. */
  givenTo(holder: string, cursor: SortCursor | null) {
    return this.assignments(`given.principal_id = ?3 AND ${allowed('access.read', '?3')}`, [holder], cursor)
  }

  /** What a role is given to and where, as the checks before giving it read them; null when any is not there. */
  async place(principal: string, resource: string, roleId: string) {
    const [role, kinds] = await Promise.all([this.role(roleId),
      this.prepare(`SELECT ${kindOf('?3')} AS principal, ${kindOf('?4')} AS scope`, principal, resource).first<{ principal: ResourceKind | null; scope: ResourceKind | null }>()])
    return role && kinds?.principal && kinds.scope ? { role, principal: kinds.principal, scope: kinds.scope } : null
  }

  /**
   * Gives role `role` to `principal` at `scope` until `expiresAt`, or changes when it ends; whether it did. Nobody gives
   * themself a role. Being an owner is for a person, across the organization and without an end.
   */
  async give(principal: string, scope: string, role: string, expiresAt: number | null) {
    const [given] = await this.db.batch([
      this.prepare(`INSERT INTO role_assignments (organization_id, principal_id, scope_id, role_id, expires_at, created_at)
        SELECT ?1, principal.id, scope.id, role.id, ?6, ?7 FROM resources principal JOIN resources scope ON scope.organization_id = ?1 AND scope.id = ?4 AND scope.kind NOT IN ('space', 'board', 'agent')
          JOIN roles role ON role.id = ?5 AND ${givable}
        WHERE principal.organization_id = ?1 AND principal.id = ?3 AND principal.kind IN ('organization', 'group', 'space') AND principal.id <> ${actingMember} AND ${mayGive('?5', '?4')}
          AND (?6 IS NULL OR ?6 > ?7) AND (?5 <> 'owner' OR (?4 = ?1 AND ?6 IS NULL AND principal.kind = 'space')) AND (NOT ${joinedByAnyone('?3')} OR ${learnerRole('?5')})
        ON CONFLICT (organization_id, principal_id, scope_id, role_id) DO UPDATE SET expires_at = excluded.expires_at RETURNING role_id`, principal, scope, role, expiresAt, Date.now()),
      this.audit({ action: 'access.given', target: principal, detail: new AuditSql(`json_object('role', role.id, 'roleName', role.name, 'scope', ?4, 'scopeName', ${resourceName('?4', kindOf('?4'))}, 'expiresAt', ?5)`) },
        { from: 'roles role', sql: 'role.id = ?3 AND changes() > 0', args: [role, scope, expiresAt] }),
      // Being given it answers whoever asked for it.
      this.prepare(`DELETE FROM access_requests WHERE ${answeredRequests}`, principal, scope),
    ])
    return given!.results.length > 0
  }

  /** Takes role `role` at `scope` from `principal`, by staff who could give it, or by the member leaving it; never from the last owner. */
  async take(principal: string, scope: string, role: string): Promise<true | 'last_owner' | null> {
    const last = `(?5 = 'owner' AND ${lastOwner('?1', '?3')})`
    const [taken] = await this.db.batch([
      this.prepare(`DELETE FROM role_assignments WHERE organization_id = ?1 AND principal_id = ?3 AND scope_id = ?4 AND role_id = ?5
        AND role_id IN (SELECT id FROM roles WHERE kind = 'general') AND NOT ${last} AND NOT ${agents('?3')} AND (?3 = ${actingMember} OR ${mayGive('?5', '?4')}) RETURNING role_id`, principal, scope, role),
      this.audit({ action: 'access.removed', target: principal, detail: new AuditSql(`json_object('role', role.id, 'roleName', role.name, 'scope', ?4, 'scopeName', ${resourceName('?4', kindOf('?4'))})`) },
        { from: 'roles role', sql: 'role.id = ?3 AND changes() > 0', args: [role, scope] }),
    ])
    if (taken!.results.length) return true
    return await this.prepare(`SELECT ${last} AND (?3 = ${actingMember} OR ${mayGive('?5', '?4')}) AS last`, principal, scope, role).first<number>('last') ? 'last_owner' : null
  }

  /** A page of the organization's audit log, newest first: the entries before `before`, or the latest. */
  async audited(before: number | null): Promise<ItemPage<OrganizationAuditEvent>> {
    const gone = (id: string) => `(SELECT COALESCE(json_extract(ended.detail, '$.name'), json_extract(ended.detail, '$.title')) FROM audit_log ended WHERE ended.organization_id = ?1 AND ended.target_id = ${id}
      AND ended.action IN ('member.deleted', 'member.invitation_revoked', 'group.deleted', 'role.deleted', 'collection.deleted', 'practice_set.deleted', 'exam.deleted', 'material.deleted') ORDER BY ended.id DESC LIMIT 1)`
    const named = (id: string) => `COALESCE(${resourceName(id, kindOf(id))}, (SELECT name FROM roles WHERE id = ${id} AND organization_id = ?1), ${gone(id)})`
    const { results } = await this.prepare(`SELECT entry.id, entry.actor_id AS actorId, ${named('entry.actor_id')} AS actorName, entry.agent_name AS agentName, entry.action,
        entry.target_id AS targetId, ${named('entry.target_id')} AS targetName, entry.detail, entry.created_at AS createdAt
      FROM audit_log entry WHERE entry.organization_id = ?1 AND ${allowed('audit.view', '?1')} AND (?3 IS NULL OR entry.id < ?3) ORDER BY entry.id DESC LIMIT ${pageLimits.auditEvents + 1}`, before)
      .all<Omit<OrganizationAuditEvent, 'detail'> & { detail: string | null }>()
    const { page, last } = pageOf(results, pageLimits.auditEvents)
    return { items: page.map(({ detail, ...event }) => ({ ...event, detail: detail === null ? null : JSON.parse(detail) }) as OrganizationAuditEvent), nextCursor: last ? String(last.id) : null }
  }
}
