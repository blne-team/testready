import { newId, pageLimits, type GroupMember, type ItemPage, type MemberGroup } from '@testready/shared'
import { capabilities } from '../../access/access'
import { ScopedRepository } from '../../access/repository'
import { actingMember, allowed, mayEnrol } from '../../access/sql/rule'
import { AuditSql } from '../../platform/audit'
import { pageOf } from '../../platform/web/http'
import { afterCursor, sortCursorOf, type SortCursor } from '../../platform/web/request'

const nameTaken = (name: string, except = "''") => `EXISTS (SELECT 1 FROM groups WHERE organization_id = ?1 AND name = ${name} AND id <> ${except})`
const groupNamed = (group: string) => `json_object('group', ${group}.id, 'groupName', ${group}.name)`

type GroupRow = Omit<MemberGroup, 'can'>

/** The groups of an organization and who is in them. What a group may do is what it is given (`AccessRepository`). */
export class GroupRepository extends ScopedRepository {
  private async withAccess(rows: GroupRow[]): Promise<MemberGroup[]> {
    const held = await capabilities(this.scope, rows.map(row => row.id))
    return rows.map(row => ({ ...row, can: held.get(row.id) ?? [] }))
  }

  /** Group `id`, and whether the session may add people to it, as it gives them its roles. */
  async group(id: string) {
    const row = await this.prepare(`SELECT g.id, g.name, g.revision, ${mayEnrol('?3')} AS enrol FROM groups g WHERE g.organization_id = ?1 AND g.id = ?3 AND ${allowed('groups.read', '?3')}`, id)
      .first<GroupRow & { enrol: number }>()
    if (!row) return null
    const { enrol, ...group } = row
    return { group: (await this.withAccess([group]))[0]!, enrol: enrol === 1 }
  }

  /** A page of the groups the session may see, by name. */
  async page(cursor: SortCursor | null): Promise<ItemPage<MemberGroup>> {
    const after = afterCursor(['g.name', 'g.id'], cursor)
    const { results } = await this.db.prepare(`SELECT g.id, g.name, g.revision FROM groups g WHERE g.organization_id = ?1 AND ${allowed('groups.read', 'g.id')}
      AND ${cursor ? '(g.name, g.id) > (?3, ?4)' : '1'} ORDER BY g.name, g.id LIMIT ${pageLimits.managerGroups + 1}`)
      .bind(this.scope.organization, this.scope.session, ...after.args).all<GroupRow>()
    const { page, last } = pageOf(results, pageLimits.managerGroups)
    return { items: await this.withAccess(page), nextCursor: last ? sortCursorOf(last.name, last.id) : null }
  }

  async create(name: string): Promise<MemberGroup | 'name_taken' | null> {
    const id = newId()
    const results = await this.db.batch<GroupRow>([
      this.prepare(`INSERT INTO resources (organization_id, id, kind, parent_id) SELECT ?1, ?3, 'group', ?1 WHERE ${allowed('groups.create', '?1')} AND NOT ${nameTaken('?4')}`, id, name),
      this.prepare(`INSERT INTO groups (organization_id, id, name) SELECT ?1, id, ?4 FROM resources WHERE organization_id = ?1 AND id = ?3 RETURNING id, name, revision`, id, name),
      this.audit({ action: 'group.created', target: id, detail: { name } }),
    ])
    const [created] = results[1]!.results
    return created ? (await this.withAccess([created]))[0]! : await this.taken(name) ? 'name_taken' : null
  }

  private async taken(name: string, except = '') {
    return (await this.prepare(`SELECT ${nameTaken('?3', '?4')} AS taken`, name, except).first<number>('taken')) === 1
  }

  /** Renames group `id` at the revision staff read. */
  async rename(id: string, name: string, revision: number): Promise<MemberGroup | 'name_taken' | null> {
    const results = await this.db.batch<GroupRow>([
      // Recorded first, over the row, which still has the name it had.
      this.audit({ action: 'group.renamed', target: id, detail: new AuditSql(`json_object('name', ?5, 'before', g.name)`) },
        { from: 'groups g', sql: `g.organization_id = ?1 AND g.id = ?3 AND g.revision = ?4 AND ${allowed('groups.write', '?3')} AND NOT ${nameTaken('?5', '?3')}`, args: [id, revision, name] }),
      this.prepare('UPDATE groups SET name = ?4, revision = revision + 1 WHERE organization_id = ?1 AND id = ?3 AND changes() = 1 RETURNING id, name, revision', id, name),
    ])
    const [renamed] = results[1]!.results
    return renamed ? (await this.withAccess([renamed]))[0]! : await this.taken(name, id) ? 'name_taken' : null
  }

  /** Deletes group `id`; its members lose the roles it gave them and nothing else. Whether it did. */
  async remove(id: string) {
    const [, deleted] = await this.db.batch([
      this.audit({ action: 'group.deleted', target: id, detail: new AuditSql(`json_object('name', g.name)`) },
        { from: 'groups g', sql: `g.organization_id = ?1 AND g.id = ?3 AND ${allowed('groups.write', '?3')}`, args: [id] }),
      this.prepare(`DELETE FROM resources WHERE organization_id = ?1 AND id = ?3 AND kind = 'group' AND changes() = 1 RETURNING id`, id),
    ])
    return deleted!.results.length > 0
  }

  async members(id: string, after: string): Promise<ItemPage<GroupMember>> {
    const { results } = await this.prepare(`SELECT member.id, member.name, member.email, member.status FROM group_members joined
      JOIN memberships member ON member.organization_id = ?1 AND member.id = joined.member_id
      WHERE joined.organization_id = ?1 AND joined.group_id = ?3 AND member.id > ?4 AND ${allowed('groups.members.read', '?3')} ORDER BY member.id LIMIT ${pageLimits.groupMembers + 1}`, id, after)
      .all<GroupMember>()
    const { page, last } = pageOf(results, pageLimits.groupMembers)
    return { items: page, nextCursor: last?.id ?? null }
  }

  /**
   * Adds the member whose id or email is `who` to group `id`: someone else, by staff who could give them the group's roles.
   * `already_member` when they are in it, null when there is no such member or the staff member may not.
   */
  async add(id: string, who: string): Promise<'added' | 'already_member' | null> {
    const chosen = `(SELECT id FROM memberships WHERE organization_id = ?1 AND (id = ?4 OR email = ?4 COLLATE NOCASE) ORDER BY id = ?4 DESC LIMIT 1)`
    const [added] = await this.db.batch<{ member_id: string }>([
      this.prepare(`INSERT INTO group_members (organization_id, member_id, group_id) SELECT ?1, chosen.id, ?3 FROM ${chosen} chosen
        WHERE chosen.id <> ${actingMember} AND ${mayEnrol('?3')} ON CONFLICT DO NOTHING RETURNING member_id`, id, who),
      this.audit({ action: 'member.added_to_group', target: new AuditSql(chosen), detail: new AuditSql(groupNamed('g')) },
        { from: 'groups g', sql: 'g.organization_id = ?1 AND g.id = ?3 AND changes() = 1', args: [id, who] }),
    ])
    if (added!.results.length) return 'added'
    const there = await this.prepare(`SELECT 1 FROM group_members WHERE organization_id = ?1 AND group_id = ?3 AND member_id = ${chosen} AND ${allowed('groups.members.write', '?3')}`, id, who).first()
    return there ? 'already_member' : null
  }

  /** Takes member `member` out of group `id`, by staff who could give the group's roles, or who are leaving it; whether it did. */
  async take(id: string, member: string) {
    const [taken] = await this.db.batch([
      this.prepare(`DELETE FROM group_members WHERE organization_id = ?1 AND group_id = ?3 AND member_id = ?4
        AND (${mayEnrol('?3')} OR (member_id = ${actingMember} AND ${allowed('groups.members.write', '?3')})) RETURNING member_id`, id, member),
      this.audit({ action: 'member.removed_from_group', target: member, detail: new AuditSql(groupNamed('g')) }, { from: 'groups g', sql: 'g.organization_id = ?1 AND g.id = ?3 AND changes() = 1', args: [id] }),
    ])
    return taken!.results.length > 0
  }
}
