import { learnerPermissions, managerPermissions, newId, pageLimits, type AccountPermission, type AccountRole, type CatalogVersion, type CollectionDelegation, type GroupDelegation, type LearnerGroup, type LearnerPermission, type LearningSpaceDraft, type LearningSpaceInput, type LessonDraft, type LessonInput, type LessonMedia, type LessonWorkspace, type ManagedAccount, type ManagedCollection, type ManagedGroupMember, type ResourceDraft, type StudyMaterialBank, type StudyMaterialDraft, type StudyMaterialInput, type StudyMaterialSummary, type TutorGuideDraft } from '@testready/shared'
import { collectionDelegations, globalManagementGrants, groupDelegations } from '../platform/staff-grants'
import { digest } from '../platform/digest'
import { pageOf } from '../platform/http'
import { activeAccount, collectionStaffAccess, groupStaffAccess, liveAccount, siteStaffAccess } from '../platform/access-sql'
import { collectionOperations, groupOperations, hasOperation, staffOperations, type CollectionOperation, type GroupOperation, type StaffOperation } from '../platform/policy'
import { materialPassages } from '../catalog/material-text'
import { replaceMaterialPassages } from '../catalog/materials'
import { latestRelease } from '../catalog/repository'

type CollectionInput = Pick<ManagedCollection, 'title' | 'audience' | 'groupIds'>
type DraftInput = Pick<ResourceDraft, 'collectionId' | 'title' | 'questions'>
type DraftRow = Omit<ResourceDraft, 'questions'> & { questions: string }
type CollectionRow = Omit<ManagedCollection, 'groupIds' | 'hasPublishedContent'> & { groupIds: string | null; hasPublishedContent: number }
type AccountRow = Omit<ManagedAccount, 'groupIds' | 'disabled' | 'permissions' | 'groupDelegations' | 'collectionDelegations'> & {
  groupIds: string | null; disabled: number; permissions: string | null; globalGrants: string | null; scopedGrants: string | null; collectionGrants: string | null
}
type GroupRow = Omit<LearnerGroup, 'permissions' | 'hasAiAssignment'> & { permissions: string | null; hasAiAssignment: number }
type AccessScope = StaffOperation | 'owner' | { operation: GroupOperation; groupId: string }

const resourceFields = 'id, collection_id AS collectionId, title, revision, published_revision AS publishedRevision'
const materialFields = "id, collection_id AS collectionId, json_extract(draft, '$.title') AS title, revision, published_revision AS publishedRevision"
const lessonDraftFields = `id, collection_id AS collectionId, space_id AS spaceId, revision, published_revision AS publishedRevision,
  json_extract(draft, '$.title') AS title, json_extract(draft, '$.position') AS position`
const spaceDraftFields = `id, collection_id AS collectionId, parent_id AS parentId, revision, published_revision AS publishedRevision,
  json_extract(draft, '$.title') AS title, json_extract(draft, '$.position') AS position`
const publishedReferencesExist = (draft: string) => `NOT EXISTS (
  SELECT 1 FROM json_each(${draft}, '$.references') ref WHERE NOT EXISTS (
    SELECT 1 FROM study_materials m JOIN collections c ON c.id = m.collection_id, json_each(m.publication, '$.sections') section
    WHERE m.id = json_extract(ref.value, '$.materialId') AND m.published_revision = json_extract(ref.value, '$.revision')
      AND c.archived_at IS NULL AND json_extract(section.value, '$.id') = json_extract(ref.value, '$.sectionId')))`
const readableReferences = (draft: string) => `NOT EXISTS (
  SELECT 1 FROM json_each(${draft}, '$.references') ref JOIN study_materials source
    ON source.id = json_extract(ref.value, '$.materialId')
  WHERE NOT ${collectionStaffAccess('content.read', 'source.collection_id')})`
/** A collection can be published once it has a practice release, a published study material or a published top-level learning space. */
const publishedContentExists = (collection: string) => `(EXISTS (SELECT 1 FROM catalog_releases WHERE collection_id = ${collection})
  OR EXISTS (SELECT 1 FROM study_materials WHERE collection_id = ${collection} AND published_revision IS NOT NULL)
  OR EXISTS (SELECT 1 FROM learning_spaces WHERE collection_id = ${collection} AND parent_id IS NULL AND published_revision IS NOT NULL))`
const groupsExist = '(SELECT COUNT(*) FROM learner_groups WHERE id IN (SELECT value FROM json_each(?))) = ?'
const viewer = `WITH viewer AS (SELECT u.id, u.role FROM users u WHERE u.id = ? AND ${liveAccount('u.id')})`
const manageableAccount = "target.id <> actor.id AND (target.role = 'learner' OR (actor.role = 'owner' AND target.role = 'manager'))"

export class ManagementRepository {
  private readonly sessionDigest: Promise<string>

  constructor(private readonly db: D1Database, private readonly actorId: string, sessionToken: string) {
    this.sessionDigest = digest(sessionToken)
  }

  private async accessFor(scope: AccessScope, condition = '1', collection?: string) {
    const access = scope === 'owner' ? "actor.role = 'owner'" : typeof scope === 'string'
      ? collection && hasOperation(collectionOperations, scope) ? collectionStaffAccess(collectionOperations[scope], collection) : siteStaffAccess(staffOperations[scope])
      : groupStaffAccess(groupOperations[scope.operation], '?')
    return {
      sql: liveAccount('?', `(${access}) AND (${condition})`),
      args: [this.actorId, await this.sessionDigest, ...(typeof scope === 'object' ? [scope.groupId] : [])],
    }
  }

  async workspace() {
    const session = await this.sessionDigest
    const groupVisible = (groupId: string) => groupStaffAccess('groups.read', groupId)
    const policyVisible = groupStaffAccess('groups.policy.read', 'g.id')
    const [groups, collections] = await this.db.batch<GroupRow | CollectionRow>([
      this.db.prepare(`${viewer} SELECT g.id, g.name,
        EXISTS (SELECT 1 FROM hosted_ai_group_routes route WHERE route.group_id = g.id) AS hasAiAssignment,
        CASE WHEN ${policyVisible} THEN g.permissions ELSE NULL END AS permissions,
        CASE WHEN ${policyVisible} THEN g.permission_revision ELSE NULL END AS permissionRevision
        FROM learner_groups g CROSS JOIN viewer actor
        WHERE ${groupVisible('g.id')} ORDER BY g.name COLLATE NOCASE, g.id`).bind(this.actorId, session),
      this.db.prepare(`${viewer} SELECT c.id, c.title, c.audience, c.revision,
        ${publishedContentExists('c.id')} AS hasPublishedContent,
        CASE WHEN c.archived_at IS NOT NULL THEN 'archived' WHEN c.published_at IS NOT NULL THEN 'published' ELSE 'draft' END AS status,
        CASE WHEN NOT EXISTS (SELECT 1 FROM collection_groups cg WHERE cg.collection_id = c.id AND NOT ${groupVisible('cg.group_id')})
          THEN (SELECT json_group_array(group_id) FROM collection_groups WHERE collection_id = c.id) ELSE NULL END AS groupIds
        FROM collections c CROSS JOIN viewer actor
        WHERE ${collectionStaffAccess('content.read', 'c.id')}
        ORDER BY c.title COLLATE NOCASE, c.id`).bind(this.actorId, session),
    ])
    return {
      groups: (groups.results as GroupRow[]).map(row => ({ ...row, hasAiAssignment: row.hasAiAssignment === 1, permissions: row.permissions === null ? null : JSON.parse(row.permissions) })),
      collections: (collections.results as CollectionRow[]).map(row => ({
        ...row, groupIds: row.groupIds === null ? null : JSON.parse(row.groupIds), hasPublishedContent: row.hasPublishedContent === 1,
      })),
    }
  }

  async accounts(query: string, after: string) {
    const memberships = siteStaffAccess('groups.members.read')
    const grants = siteStaffAccess('accounts.grants.read')
    const { results } = await this.db.prepare(`
      ${viewer}
      SELECT u.id, u.email, u.role, u.disabled_at IS NOT NULL AS disabled,
        CASE WHEN ${memberships} THEN (SELECT json_group_array(group_id) FROM group_members WHERE user_id = u.id) END AS groupIds,
        CASE WHEN ${grants} THEN u.access_revision END AS accessRevision,
        CASE WHEN ${grants} THEN (SELECT json_group_array(permission) FROM account_permissions WHERE user_id = u.id) END AS permissions,
        CASE WHEN ${grants} THEN (SELECT json_group_array(permission) FROM management_grants WHERE user_id = u.id AND group_id IS NULL) END AS globalGrants,
        CASE WHEN ${grants} THEN (SELECT json_group_array(json_object('groupId', group_id, 'permission', permission))
          FROM management_grants WHERE user_id = u.id AND group_id IS NOT NULL) END AS scopedGrants,
        CASE WHEN actor.role = 'owner' THEN (SELECT json_group_array(json_object('collectionId', collection_id, 'permission', permission))
          FROM collection_management_grants WHERE user_id = u.id) END AS collectionGrants
      FROM users u CROSS JOIN viewer actor
      WHERE ${siteStaffAccess(staffOperations['directory.read'])}
        AND u.id > ? AND (instr(u.id, ?) > 0 OR instr(lower(u.email), lower(?)) > 0)
      ORDER BY u.id LIMIT ?
    `).bind(this.actorId, await this.sessionDigest, after, query, query, pageLimits.accounts + 1).all<AccountRow>()
    const { page, last } = pageOf(results, pageLimits.accounts)
    const accounts: ManagedAccount[] = page.map(({ permissions, globalGrants, scopedGrants, collectionGrants, ...row }) => {
      const personal: string[] = permissions === null ? [] : JSON.parse(permissions)
      return {
        ...row,
        disabled: row.disabled === 1,
        groupIds: row.groupIds === null ? null : JSON.parse(row.groupIds),
        permissions: permissions === null ? null : [
          ...learnerPermissions.filter(permission => personal.includes(permission)),
          ...(row.role === 'manager' ? globalManagementGrants(JSON.parse(globalGrants!)) : []),
        ],
        groupDelegations: scopedGrants === null ? null : row.role === 'manager' ? groupDelegations(JSON.parse(scopedGrants)) : [],
        collectionDelegations: collectionGrants === null ? null : row.role === 'manager' ? collectionDelegations(JSON.parse(collectionGrants)) : [],
      }
    })
    return { accounts, next: last?.id ?? null }
  }

  async auditLog() {
    const access = await this.accessFor('audit.read', "a.action != 'practice_tutor.report_read' OR actor.role = 'owner'")
    const { results } = await this.db.prepare(`
      SELECT a.id, a.actor_id AS actorId, u.email AS actorEmail, a.action, a.target_id AS targetId,
        t.email AS targetEmail, a.detail, a.created_at AS createdAt
      FROM manager_audit a LEFT JOIN users u ON u.id = a.actor_id LEFT JOIN users t ON t.id = a.target_id
      WHERE ${access.sql} ORDER BY a.id DESC LIMIT ?
    `).bind(...access.args, pageLimits.auditEvents).all()
    return results
  }

  private audit(action: string, target: string, detail: string | null = null) {
    return this.db.prepare(`
      INSERT INTO manager_audit (actor_id, action, target_id, detail, created_at)
      SELECT ?, ?, ?, ?, ? WHERE changes() > 0
    `).bind(this.actorId, action, target, detail, Date.now())
  }

  private async write(statement: D1PreparedStatement, action: string, target: string, detail?: string) {
    const [updated] = await this.db.batch([statement, this.audit(action, target, detail)])
    return updated.meta.changes > 0
  }

  async createGroup(id: string, name: string) {
    const access = await this.accessFor('group.create')
    return this.write(this.db.prepare(`INSERT INTO learner_groups (id, name, permissions)
      SELECT ?, ?, ? WHERE ${access.sql} ON CONFLICT DO NOTHING`)
      .bind(id, name, '[]', ...access.args), 'group.created', id, name)
  }

  async setGroupPermissions(id: string, permissions: LearnerPermission[], revision: number) {
    const access = await this.accessFor('owner')
    return this.write(this.db.prepare(`
      UPDATE learner_groups SET permissions = ?, permission_revision = permission_revision + 1
      WHERE id = ? AND permission_revision = ? AND ${access.sql}
    `).bind(JSON.stringify(permissions), id, revision, ...access.args),
    'group.permissions_changed', id, JSON.stringify(permissions))
  }

  async renameGroup(groupId: string, expectedName: string, name: string) {
    const scope = await this.accessFor({ operation: 'group.rename', groupId })
    return this.write(this.db.prepare(`UPDATE learner_groups SET name = ?
      WHERE id = ? AND name = ? AND name <> ? AND ${scope.sql}
        AND NOT EXISTS (SELECT 1 FROM learner_groups WHERE name = ? COLLATE NOCASE AND id <> ?)`)
      .bind(name, groupId, expectedName, name, ...scope.args, name, groupId), 'group.renamed', groupId, name)
  }

  async deleteGroup(groupId: string) {
    const scope = await this.accessFor({ operation: 'group.rename', groupId })
    // Authorize and capture the current name before the delete cascades to the actor's group delegation.
    const [, deleted] = await this.db.batch([
      this.db.prepare(`INSERT INTO manager_audit (actor_id, action, target_id, detail, created_at)
        SELECT ?, 'group.deleted', id, json_object('name', name), ? FROM learner_groups WHERE id = ? AND ${scope.sql}`)
        .bind(this.actorId, Date.now(), groupId, ...scope.args),
      this.db.prepare('DELETE FROM learner_groups WHERE id = ? AND changes() = 1 RETURNING id').bind(groupId),
    ])
    return deleted.results.length === 1
  }

  async members(groupId: string, after: string) {
    const access = await this.accessFor({ operation: 'group.roster', groupId })
    const { results } = await this.db.prepare(`
      SELECT u.id, u.email, u.role FROM group_members m JOIN users u ON u.id = m.user_id
      WHERE m.group_id = ? AND u.id > ? AND ${access.sql}
      ORDER BY u.id LIMIT ?
    `).bind(groupId, after, ...access.args, pageLimits.groupMembers + 1).all<ManagedGroupMember>()
    const { page, last } = pageOf(results, pageLimits.groupMembers)
    return { members: page, next: last?.id ?? null }
  }

  async membership(groupId: string, userId: string, joined: boolean) {
    const scope = await this.accessFor({ operation: 'group.enroll', groupId },
      `EXISTS (SELECT 1 FROM users target WHERE target.id = ? AND ${manageableAccount})`)
    const args = [...scope.args, userId]
    const statement = joined
      ? this.db.prepare(`INSERT INTO group_members (group_id, user_id)
          SELECT g.id, u.id FROM learner_groups g, users u WHERE g.id = ? AND u.id = ?
            AND u.disabled_at IS NULL AND ${scope.sql}
          ON CONFLICT DO NOTHING`).bind(groupId, userId, ...args)
      : this.db.prepare(`DELETE FROM group_members WHERE group_id = ? AND user_id = ?
          AND ${scope.sql}`).bind(groupId, userId, ...args)
    return this.write(statement, joined ? 'group.member_added' : 'group.member_removed', userId, groupId)
  }

  /** Adds the one matching account; `member` when it already belongs to the group, `false` when none matches. */
  async enrollMember(groupId: string, emailOrId: string): Promise<'added' | 'member' | false> {
    const scope = await this.accessFor({ operation: 'group.enroll', groupId }, manageableAccount)
    const eligible = `SELECT target.id FROM users target
      WHERE (target.id = ? OR target.email = ? COLLATE NOCASE)
        AND ${activeAccount('target')} AND ${scope.sql}`
    const selection = `WITH matches AS (${eligible} LIMIT 2),
      selected AS (SELECT id FROM matches WHERE (SELECT COUNT(*) FROM matches) = 1)`
    const args = [emailOrId, emailOrId, ...scope.args]
    const [updated] = await this.db.batch([
      this.db.prepare(`${selection}
        INSERT INTO group_members (group_id, user_id)
        SELECT g.id, selected.id FROM learner_groups g CROSS JOIN selected WHERE g.id = ?
        ON CONFLICT DO NOTHING`).bind(...args, groupId),
      this.db.prepare(`INSERT INTO manager_audit (actor_id, action, target_id, detail, created_at)
        SELECT ?, 'group.member_added', user_id, ?, ? FROM group_members
        WHERE group_id = ? AND changes() = 1 AND rowid = last_insert_rowid()`)
        .bind(this.actorId, groupId, Date.now(), groupId),
    ])
    if (updated.meta.changes === 1) return 'added'
    const member = await this.db.prepare(`${selection}
      SELECT 1 FROM group_members m JOIN selected ON selected.id = m.user_id WHERE m.group_id = ?`).bind(...args, groupId).first()
    return member ? 'member' : false
  }

  async canControlAccount(id: string, operation: 'account.status' | 'account.revoke') {
    const access = await this.accessFor(operation, manageableAccount)
    return !!await this.db.prepare(`SELECT 1 FROM users target WHERE target.id = ? AND ${access.sql}`)
      .bind(id, ...access.args).first()
  }

  async accountStatus(id: string, disabled: boolean) {
    const stamp = disabled ? Date.now() : null
    const access = await this.accessFor('account.status', manageableAccount)
    const [updated] = await this.db.batch([
      this.db.prepare(`UPDATE users AS target SET disabled_at = ? WHERE id = ?
        AND (disabled_at IS NOT NULL) <> ? AND ${access.sql}`).bind(stamp, id, Number(disabled), ...access.args),
      this.audit(disabled ? 'account.suspended' : 'account.reactivated', id),
      this.db.prepare(`DELETE FROM sessions WHERE user_id = ? AND ? = 1 AND changes() > 0`).bind(id, Number(disabled)),
    ])
    return updated.meta.changes === 1
  }

  async revokeSessions(id: string) {
    const access = await this.accessFor('account.revoke',
      `EXISTS (SELECT 1 FROM users target WHERE target.id = sessions.user_id AND ${manageableAccount})`)
    return this.write(this.db.prepare(`DELETE FROM sessions WHERE user_id = ? AND ${access.sql}`)
      .bind(id, ...access.args), 'account.sessions_revoked', id)
  }

  /**
   * Deletes a learner or manager account and, through the schema's cascades, everything it owns: sign-ins and sessions,
   * grants and memberships, practice, learning, tutor records and saved conversations. Owners and the actor are kept.
   */
  async deleteAccount(id: string) {
    const access = await this.accessFor('owner', "target.id <> actor.id AND target.role <> 'owner'")
    return this.write(this.db.prepare(`DELETE FROM users AS target WHERE target.id = ? AND ${access.sql}`).bind(id, ...access.args),
      'account.deleted', id)
  }

  /** Whether the owner can see the account, to tell a protected account from a missing one. */
  async accountExists(id: string) {
    const access = await this.accessFor('owner')
    return !!await this.db.prepare(`SELECT 1 FROM users target WHERE target.id = ? AND ${access.sql}`).bind(id, ...access.args).first()
  }

  async accountRole(id: string, role: Exclude<AccountRole, 'owner'>, revision: number) {
    const access = await this.accessFor('owner')
    const token = newId()
    const demoted = `EXISTS (SELECT 1 FROM users WHERE id = ? AND access_write_token = ? AND role = 'learner')`
    const [updated] = await this.db.batch([
      this.db.prepare(`UPDATE users SET role = ?, access_revision = access_revision + 1, access_write_token = ?
        WHERE id = ? AND access_revision = ? AND role <> 'owner' AND role <> ? AND ${access.sql}`)
        .bind(role, token, id, revision, role, ...access.args),
      this.audit('account.role_changed', id, role),
      this.db.prepare(`DELETE FROM management_grants WHERE user_id = ? AND ${demoted}`).bind(id, id, token),
      this.db.prepare(`DELETE FROM collection_management_grants WHERE user_id = ? AND ${demoted}`).bind(id, id, token),
    ])
    return updated.meta.changes === 1
  }

  private async replaceAccountAccess(
    id: string, revision: number, action: string, detail: string, condition: string, args: (string | number)[],
    statements: (applied: string, args: [string, string]) => D1PreparedStatement[],
  ) {
    const token = newId()
    const applied = 'EXISTS (SELECT 1 FROM users WHERE id = ? AND access_write_token = ?)'
    const appliedArgs: [string, string] = [id, token]
    // Authorize and advance the revision once. Only this batch can match its write token.
    const [updated] = await this.db.batch([
      this.db.prepare(`UPDATE users SET access_revision = access_revision + 1, access_write_token = ?
        WHERE id = ? AND access_revision = ? AND ${condition}`).bind(token, id, revision, ...args),
      ...statements(applied, appliedArgs),
      this.db.prepare(`INSERT INTO manager_audit (actor_id, action, target_id, detail, created_at)
        SELECT ?, ?, ?, ?, ? WHERE ${applied}`).bind(this.actorId, action, id, detail, Date.now(), ...appliedArgs),
    ])
    return updated.meta.changes === 1
  }

  async setPermissions(id: string, permissions: AccountPermission[], revision: number) {
    const staff = managerPermissions.filter(permission => permissions.includes(permission))
    const learning = learnerPermissions.filter(permission => permissions.includes(permission))
    const access = await this.accessFor('owner')
    const condition = `role <> 'owner' AND (? = 0 OR role = 'manager') AND ${access.sql}`
    return this.replaceAccountAccess(id, revision, 'account.permissions_changed', JSON.stringify({ permissions }),
      condition, [staff.length, ...access.args], (applied, args) => [
      this.db.prepare(`DELETE FROM account_permissions WHERE user_id = ? AND ${applied}`).bind(id, ...args),
      this.db.prepare(`INSERT INTO account_permissions (user_id, permission) SELECT ?, value FROM json_each(?)
        WHERE ${applied}`).bind(id, JSON.stringify(learning), ...args),
      this.db.prepare(`DELETE FROM management_grants WHERE user_id = ? AND group_id IS NULL AND ${applied}`).bind(id, ...args),
      this.db.prepare(`INSERT INTO management_grants (user_id, permission) SELECT ?, value FROM json_each(?)
        WHERE ${applied}`).bind(id, JSON.stringify(staff), ...args),
    ])
  }

  async setGroupDelegation(id: string, delegation: GroupDelegation, revision: number) {
    const { groupId, permissions } = delegation
    const access = await this.accessFor('owner')
    const condition = `role = 'manager' AND ${access.sql} AND EXISTS (SELECT 1 FROM learner_groups WHERE id = ?)`
    const detail = JSON.stringify(delegation)
    return this.replaceAccountAccess(id, revision, 'account.group_delegation_changed', detail, condition,
      [...access.args, groupId], (applied, args) => [
      this.db.prepare(`DELETE FROM management_grants WHERE user_id = ? AND group_id = ? AND ${applied}`)
        .bind(id, groupId, ...args),
      this.db.prepare(`INSERT INTO management_grants (user_id, group_id, permission)
        SELECT ?, ?, value FROM json_each(?) WHERE ${applied}`)
        .bind(id, groupId, JSON.stringify(permissions), ...args),
    ])
  }

  async setCollectionDelegation(id: string, delegation: CollectionDelegation, revision: number) {
    const { collectionId, permissions } = delegation
    const access = await this.accessFor('owner')
    const condition = `role = 'manager' AND ${access.sql} AND EXISTS (SELECT 1 FROM collections WHERE id = ?)`
    return this.replaceAccountAccess(id, revision, 'account.collection_delegation_changed', JSON.stringify(delegation),
      condition, [...access.args, collectionId], (applied, args) => [
        this.db.prepare(`DELETE FROM collection_management_grants WHERE user_id = ? AND collection_id = ? AND ${applied}`)
          .bind(id, collectionId, ...args),
        this.db.prepare(`INSERT INTO collection_management_grants (user_id, collection_id, permission)
          SELECT ?, ?, value FROM json_each(?) WHERE ${applied}`).bind(id, collectionId, JSON.stringify(permissions), ...args),
      ])
  }

  async saveCollection(id: string, input: CollectionInput, revision: number | null) {
    const token = newId()
    const groups = JSON.stringify(input.groupIds)
    const canEditAudience = revision === null ? siteStaffAccess('content.audience.write') : collectionStaffAccess('content.audience.write', 'collections.id')
    const visible = (groupId: string) => groupStaffAccess('groups.read', groupId)
    const oldVisible = `NOT EXISTS (SELECT 1 FROM collection_groups existing
      WHERE existing.collection_id = collections.id AND NOT ${visible('existing.group_id')})`
    const newVisible = `NOT EXISTS (SELECT 1 FROM json_each(?) incoming WHERE NOT ${visible('incoming.value')})`
    const unchanged = `(audience = ? AND (? IS NULL OR (
      (SELECT COUNT(*) FROM collection_groups WHERE collection_id = collections.id) = ? AND
      NOT EXISTS (SELECT 1 FROM collection_groups WHERE collection_id = collections.id
        AND group_id NOT IN (SELECT value FROM json_each(?))))))`
    const access = revision === null
      ? await this.accessFor('content.edit', `(? = 'signed_in' OR (${canEditAudience} AND ${newVisible}))`)
      : await this.accessFor('content.edit', `((? IS NULL AND audience = ?) OR (? IS NOT NULL AND ${oldVisible} AND
          (${unchanged} OR (${canEditAudience} AND ${newVisible}))))`, 'collections.id')
    const statement = revision === null
      ? this.db.prepare(`INSERT INTO collections (id, title, audience, write_token)
          SELECT ?, ?, ?, ? WHERE ${groupsExist} AND ${access.sql}
          ON CONFLICT DO NOTHING`)
        .bind(id, input.title, input.audience, token, groups, input.groupIds?.length ?? 0, ...access.args, input.audience, groups)
      : this.db.prepare(`UPDATE collections SET title = ?, audience = ?, write_token = ?, revision = revision + 1
          WHERE id = ? AND revision = ? AND (? IS NULL OR ${groupsExist})
            AND ${access.sql}`)
        .bind(input.title, input.audience, token, id, revision, input.groupIds === null ? null : groups,
          groups, input.groupIds?.length ?? 0, ...access.args,
          input.groupIds === null ? null : groups, input.audience, input.groupIds === null ? null : groups,
          input.audience, input.groupIds === null ? null : groups, input.groupIds?.length ?? 0, groups, groups)
    const [updated] = await this.db.batch([
      statement,
      this.db.prepare(`INSERT INTO manager_audit (actor_id, action, target_id, detail, created_at)
        SELECT ?2, ?3, c.id, json_object('audience', c.audience,
          'addedGroupIds', (SELECT json_group_array(value) FROM json_each(?1) incoming
            WHERE NOT EXISTS (SELECT 1 FROM collection_groups old WHERE old.collection_id = c.id AND old.group_id = incoming.value)),
          'removedGroupIds', (SELECT json_group_array(group_id) FROM collection_groups old WHERE old.collection_id = c.id AND ?1 IS NOT NULL
            AND NOT EXISTS (SELECT 1 FROM json_each(?1) incoming WHERE incoming.value = old.group_id))), ?4
        FROM collections c WHERE c.id = ?5 AND c.write_token = ?6`)
        .bind(input.groupIds === null ? null : groups, this.actorId, revision === null ? 'collection.created' : 'collection.updated', Date.now(), id, token),
      this.db.prepare(`DELETE FROM collection_groups WHERE collection_id = ? AND ? IS NOT NULL AND EXISTS
        (SELECT 1 FROM collections WHERE id = ? AND write_token = ?)`).bind(id, input.groupIds === null ? null : groups, id, token),
      this.db.prepare(`INSERT INTO collection_groups (collection_id, group_id)
        SELECT c.id, j.value FROM collections c, json_each(?) j WHERE c.id = ? AND c.write_token = ? AND ? IS NOT NULL`)
        .bind(groups, id, token, input.groupIds === null ? null : groups),
    ])
    return updated.meta.changes === 1
  }

  async collectionStatus(id: string, revision: number, published: boolean) {
    const now = Date.now()
    const access = await this.accessFor('content.publish', '1', 'collections.id')
    const statement = published
      ? this.db.prepare(`UPDATE collections SET published_at = COALESCE(published_at, ?), archived_at = NULL, revision = revision + 1
          WHERE id = ? AND revision = ? AND (published_at IS NULL OR archived_at IS NOT NULL)
          AND ${publishedContentExists('collections.id')}
          AND ${access.sql}`).bind(now, id, revision, ...access.args)
      : this.db.prepare(`UPDATE collections SET archived_at = ?, revision = revision + 1
          WHERE id = ? AND revision = ? AND published_at IS NOT NULL AND archived_at IS NULL AND ${access.sql}`).bind(now, id, revision, ...access.args)
    return this.write(statement, published ? 'collection.published' : 'collection.archived', id)
  }

  async drafts(collectionId: string) {
    const access = await this.accessFor('content.read', '1', 'resource_drafts.collection_id')
    const { results } = await this.db.prepare(`SELECT ${resourceFields} FROM resource_drafts
      WHERE collection_id = ? AND ${access.sql} ORDER BY title COLLATE NOCASE, id`)
      .bind(collectionId, ...access.args).all<Omit<ResourceDraft, 'questions'>>()
    return results
  }

  async draft(id: string): Promise<ResourceDraft | null> {
    const access = await this.accessFor('content.read', '1', 'resource_drafts.collection_id')
    const row = await this.db.prepare(`SELECT ${resourceFields}, questions FROM resource_drafts WHERE id = ? AND ${access.sql}`)
      .bind(id, ...access.args).first<DraftRow>()
    if (!row) return null
    const questions: ResourceDraft['questions'] = JSON.parse(row.questions)
    return { ...row, questions }
  }

  async saveDraft(id: string, input: DraftInput, revision: number | null) {
    const questions = JSON.stringify(input.questions)
    const access = await this.accessFor('content.edit', '1', revision === null ? 'collections.id' : 'resource_drafts.collection_id')
    const statement = revision === null
      ? this.db.prepare(`INSERT INTO resource_drafts (id, collection_id, title, questions)
          SELECT ?, id, ?, ? FROM collections WHERE id = ? AND ${access.sql} ON CONFLICT DO NOTHING`)
        .bind(id, input.title, questions, input.collectionId, ...access.args)
      : this.db.prepare(`UPDATE resource_drafts SET title = ?, questions = ?, revision = revision + 1
          WHERE id = ? AND collection_id = ? AND revision = ? AND ${access.sql}`)
        .bind(input.title, questions, id, input.collectionId, revision, ...access.args)
    return this.write(statement, revision === null ? 'resource.created' : 'resource.updated', id)
  }

  async publishDraft(id: string, revision: number) {
    const token = newId()
    const access = await this.accessFor('content.publish', '1', 'd.collection_id')
    const [published] = await this.db.batch([
      this.db.prepare(`INSERT INTO catalog_releases (collection_id, slug, version, title, publication_id)
        SELECT d.collection_id, d.id,
          COALESCE((SELECT MAX(r.version) FROM catalog_releases r WHERE r.slug = d.id), 0) + 1,
          d.title, ? FROM resource_drafts d WHERE d.id = ? AND d.revision = ? AND d.published_revision IS NOT d.revision AND ${access.sql}`)
        .bind(token, id, revision, ...access.args),
      this.audit('resource.published', id, String(revision)),
      this.db.prepare(`INSERT INTO catalog_questions (release_id, id, position, question_type, stem, options)
        SELECT r.id, json_extract(j.value, '$.id'), j.key, json_extract(j.value, '$.type'),
          json_extract(j.value, '$.stem'), json_extract(j.value, '$.options')
        FROM catalog_releases r JOIN resource_drafts d ON d.id = r.slug, json_each(d.questions) j WHERE r.publication_id = ?`).bind(token),
      this.db.prepare(`INSERT INTO catalog_answer_keys (release_id, question_id, answer, analysis)
        SELECT r.id, json_extract(j.value, '$.id'), json_extract(j.value, '$.answer'), json_extract(j.value, '$.analysis')
        FROM catalog_releases r JOIN resource_drafts d ON d.id = r.slug, json_each(d.questions) j WHERE r.publication_id = ?`).bind(token),
      this.db.prepare(`UPDATE resource_drafts SET published_revision = revision WHERE id = ? AND EXISTS
        (SELECT 1 FROM catalog_releases WHERE publication_id = ?)`).bind(id, token),
    ])
    return published.meta.changes === 1
  }

  async canAccessContent(id: string, operation: CollectionOperation, kind: 'collection' | 'resource' | 'material' | 'space' | 'lesson' = 'collection') {
    const tables = { collection: 'collections', resource: 'resource_drafts', material: 'study_materials', space: 'learning_spaces', lesson: 'learning_lessons' }
    const access = await this.accessFor(operation, '1', kind === 'collection' ? 'item.id' : 'item.collection_id')
    return !!await this.db.prepare(`SELECT 1 FROM ${tables[kind]} item WHERE item.id = ? AND ${access.sql}`).bind(id, ...access.args).first()
  }

  async lessonWorkspace(collectionId: string): Promise<LessonWorkspace> {
    const access = await this.accessFor('content.read', '1', 'item.collection_id')
    const sources = await this.accessFor('content.read', '1', 'm.collection_id')
    const [spaces, lessons, materials, banks, guide] = await this.db.batch([
      this.db.prepare(`SELECT ${spaceDraftFields} FROM learning_spaces item WHERE collection_id = ? AND ${access.sql}
        ORDER BY position, title COLLATE NOCASE, id`).bind(collectionId, ...access.args),
      this.db.prepare(`SELECT ${lessonDraftFields} FROM learning_lessons item WHERE collection_id = ? AND ${access.sql}
        ORDER BY position, title, id`).bind(collectionId, ...access.args),
      this.db.prepare(`SELECT m.id, m.published_revision AS revision,
        json_extract(m.publication, '$.title') AS title, json_extract(m.publication, '$.edition') AS edition,
        (SELECT json_group_array(json_object('id', json_extract(section.value, '$.id'), 'locator', json_extract(section.value, '$.locator')))
          FROM json_each(m.publication, '$.sections') section) AS sections
        FROM study_materials m JOIN collections c ON c.id = m.collection_id
        WHERE m.published_revision IS NOT NULL AND c.archived_at IS NULL AND ${sources.sql}
        ORDER BY title COLLATE NOCASE, m.id`).bind(...sources.args),
      this.db.prepare(`SELECT slug, version, title FROM catalog_releases item
        WHERE collection_id = ? AND ${access.sql} AND ${latestRelease('item')}
        ORDER BY title COLLATE NOCASE, slug`).bind(collectionId, ...access.args),
      this.db.prepare(`SELECT instructions, revision, published_revision AS publishedRevision FROM learning_guides item
        WHERE collection_id = ? AND ${access.sql}`).bind(collectionId, ...access.args),
    ])
    const publishedMaterials = materials.results as (Omit<LessonWorkspace['materials'][number], 'sections'> & { sections: string })[]
    return {
      spaces: spaces.results as LessonWorkspace['spaces'],
      lessons: lessons.results as LessonWorkspace['lessons'],
      materials: publishedMaterials.map(row => ({ ...row, sections: JSON.parse(row.sections) })),
      banks: banks.results as LessonWorkspace['banks'],
      guide: (guide.results[0] as TutorGuideDraft | undefined) ?? null,
    }
  }

  async learningSpace(id: string): Promise<LearningSpaceDraft | null> {
    const access = await this.accessFor('content.read', '1', 'learning_spaces.collection_id')
    const row = await this.db.prepare(`SELECT ${spaceDraftFields}, draft FROM learning_spaces WHERE id = ? AND ${access.sql}`)
      .bind(id, ...access.args).first<LessonWorkspace['spaces'][number] & { draft: string }>()
    if (!row) return null
    const { draft, ...summary } = row
    return { ...summary, ...JSON.parse(draft) as LearningSpaceInput }
  }

  async saveLearningSpace(id: string, collectionId: string, parentId: string | null, input: LearningSpaceInput, revision: number | null) {
    const access = await this.accessFor('content.edit', '1', revision === null ? 'c.id' : 'learning_spaces.collection_id')
    const draft = JSON.stringify(input)
    const statement = revision === null
      ? this.db.prepare(`INSERT INTO learning_spaces (id, collection_id, parent_id, draft)
          SELECT ?1, c.id, ?3, ?4 FROM collections c WHERE c.id = ?2
          AND (?3 IS NULL OR EXISTS (SELECT 1 FROM learning_spaces p WHERE p.id = ?3 AND p.collection_id = c.id))
          AND ?1 IS NOT ?3 AND ${access.sql} ON CONFLICT DO NOTHING`).bind(id, collectionId, parentId, draft, ...access.args)
      : this.db.prepare(`UPDATE learning_spaces SET draft = ?, revision = revision + 1
          WHERE id = ? AND collection_id = ? AND parent_id IS ? AND revision = ? AND ${access.sql}`)
        .bind(draft, id, collectionId, parentId, revision, ...access.args)
    return this.write(statement, revision === null ? 'learning_space.created' : 'learning_space.updated', id)
  }

  async learningSpaceStatus(id: string, revision: number, publish: boolean) {
    const access = await this.accessFor('content.publish', publish ? readableReferences('s.draft') : '1', 's.collection_id')
    const statement = publish
      ? this.db.prepare(`UPDATE learning_spaces AS s SET publication = draft, published_revision = revision
        WHERE id = ? AND revision = ? AND published_revision IS NOT revision AND ${publishedReferencesExist('s.draft')} AND ${access.sql}`)
      : this.db.prepare(`UPDATE learning_spaces AS s SET publication = NULL, published_revision = NULL
        WHERE id = ? AND revision = ? AND published_revision IS NOT NULL AND ${access.sql}`)
    return this.write(statement.bind(id, revision, ...access.args),
      publish ? 'learning_space.published' : 'learning_space.withdrawn', id, String(revision))
  }

  async lessonQuestions(collectionId: string, { slug, version }: CatalogVersion) {
    const access = await this.accessFor('content.read', '1', 'r.collection_id')
    const { results } = await this.db.prepare(`SELECT q.id, q.stem FROM catalog_questions q
      JOIN catalog_releases r ON r.id = q.release_id
      WHERE r.collection_id = ? AND (r.slug, r.version) = (?, ?) AND ${access.sql}
      ORDER BY q.position`).bind(collectionId, slug, version, ...access.args).all<{ id: string; stem: string }>()
    return results
  }

  async lesson(id: string) {
    const access = await this.accessFor('content.read', '1', 'learning_lessons.collection_id')
    const row = await this.db.prepare(`SELECT ${lessonDraftFields}, draft FROM learning_lessons WHERE id = ? AND ${access.sql}`)
      .bind(id, ...access.args).first<LessonWorkspace['lessons'][number] & { draft: string }>()
    if (!row) return null
    const { draft, ...summary } = row
    return { ...summary, ...JSON.parse(draft) as LessonInput } satisfies LessonDraft
  }

  async saveLesson(id: string, collectionId: string, spaceId: string, input: LessonInput, revision: number | null) {
    if (revision === null && input.media) return false
    const access = await this.accessFor('content.edit', '1', revision === null ? 'learning_spaces.collection_id' : 'learning_lessons.collection_id')
    const draft = JSON.stringify(input)
    const statement = revision === null
      ? this.db.prepare(`INSERT INTO learning_lessons (id, collection_id, space_id, draft)
        SELECT ?, collection_id, id, ? FROM learning_spaces WHERE id = ? AND collection_id = ? AND ${access.sql}
        ON CONFLICT DO NOTHING`).bind(id, draft, spaceId, collectionId, ...access.args)
      : this.db.prepare(`UPDATE learning_lessons SET draft = ?, revision = revision + 1
        WHERE id = ? AND collection_id = ? AND space_id = ? AND revision = ? AND ${access.sql}
          AND (? IS NULL OR (json_extract(draft, '$.media.id'), json_extract(draft, '$.media.contentType'), json_extract(draft, '$.media.durationMs')) = (?, ?, ?))`)
        .bind(draft, id, collectionId, spaceId, revision, ...access.args, input.media?.id ?? null,
          input.media?.id ?? null, input.media?.contentType ?? null, input.media?.durationMs ?? null)
    return this.write(statement, revision === null ? 'lesson.created' : 'lesson.updated', id)
  }

  async attachLessonMedia(id: string, revision: number, media: LessonMedia) {
    const access = await this.accessFor('content.edit', '1', 'learning_lessons.collection_id')
    const statement = this.db.prepare(`UPDATE learning_lessons SET draft = json_set(draft, '$.media', json(?)), revision = revision + 1
      WHERE id = ? AND revision = ? AND ${access.sql}`).bind(JSON.stringify(media), id, revision, ...access.args)
    return this.write(statement, 'lesson.media_attached', id)
  }

  async lessonStatus(id: string, revision: number, publish: boolean) {
    const access = await this.accessFor('content.publish', publish ? readableReferences('l.draft') : '1', 'l.collection_id')
    const statement = publish
      ? this.db.prepare(`UPDATE learning_lessons AS l SET publication = draft, published_revision = revision
        WHERE id = ? AND revision = ? AND published_revision IS NOT revision AND ${access.sql}
        AND ${publishedReferencesExist('l.draft')}
        AND (json_extract(l.draft, '$.media.id') IS NULL OR json_array_length(l.draft, '$.media.cues') > 0)
        AND (json_type(l.draft, '$.practice') = 'null' OR EXISTS (
          SELECT 1 FROM catalog_releases r WHERE r.collection_id = l.collection_id
            AND (r.slug, r.version) = (json_extract(l.draft, '$.practice.slug'), json_extract(l.draft, '$.practice.version'))
            AND ${latestRelease('r')}
            AND NOT EXISTS (SELECT 1 FROM json_each(l.draft, '$.practice.questionIds') choice WHERE NOT EXISTS (
              SELECT 1 FROM catalog_questions q WHERE q.release_id = r.id AND q.id = choice.value))
            AND NOT EXISTS (
              SELECT 1 FROM learning_lessons other, json_each(other.publication, '$.practice.questionIds') question
              WHERE other.collection_id = l.collection_id AND other.id <> l.id
                AND (r.slug, r.version) = (json_extract(other.publication, '$.practice.slug'),
                  json_extract(other.publication, '$.practice.version'))
                AND question.value IN (SELECT value FROM json_each(l.draft, '$.practice.questionIds')))))`)
      : this.db.prepare(`UPDATE learning_lessons AS l SET publication = NULL, published_revision = NULL
        WHERE id = ? AND revision = ? AND published_revision IS NOT NULL AND ${access.sql}`)
    return this.write(statement.bind(id, revision, ...access.args), publish ? 'lesson.published' : 'lesson.withdrawn', id, String(revision))
  }

  async saveGuide(collectionId: string, instructions: string, revision: number | null) {
    const access = await this.accessFor('content.edit', '1', revision === null ? 'collections.id' : 'learning_guides.collection_id')
    const statement = revision === null
      ? this.db.prepare(`INSERT INTO learning_guides (collection_id, instructions)
        SELECT id, ? FROM collections WHERE id = ? AND ${access.sql} ON CONFLICT DO NOTHING`).bind(instructions, collectionId, ...access.args)
      : this.db.prepare(`UPDATE learning_guides SET instructions = ?, revision = revision + 1
        WHERE collection_id = ? AND revision = ? AND ${access.sql}`).bind(instructions, collectionId, revision, ...access.args)
    return this.write(statement, revision === null ? 'tutor_guide.created' : 'tutor_guide.updated', collectionId)
  }

  async guideStatus(collectionId: string, revision: number, publish: boolean) {
    const access = await this.accessFor('content.publish', '1', 'learning_guides.collection_id')
    const statement = publish
      ? this.db.prepare(`UPDATE learning_guides SET publication = instructions, published_revision = revision
        WHERE collection_id = ? AND revision = ? AND published_revision IS NOT revision AND ${access.sql}`)
      : this.db.prepare(`UPDATE learning_guides SET publication = NULL, published_revision = NULL
        WHERE collection_id = ? AND revision = ? AND published_revision IS NOT NULL AND ${access.sql}`)
    return this.write(statement.bind(collectionId, revision, ...access.args), publish ? 'tutor_guide.published' : 'tutor_guide.withdrawn', collectionId, String(revision))
  }

  async materials(collectionId: string) {
    const access = await this.accessFor('content.read', '1', 'study_materials.collection_id')
    const banksAccess = await this.accessFor('content.read', '1', 'r.collection_id')
    const [materials, banks] = await this.db.batch<StudyMaterialSummary | StudyMaterialBank>([
      this.db.prepare(`SELECT ${materialFields} FROM study_materials WHERE collection_id = ? AND ${access.sql}
        ORDER BY title COLLATE NOCASE, id`).bind(collectionId, ...access.args),
      this.db.prepare(`SELECT r.slug, r.title, c.title AS collectionTitle FROM catalog_releases r
        JOIN collections c ON c.id = r.collection_id
        WHERE ${latestRelease('r')} AND ${banksAccess.sql}
        ORDER BY collectionTitle COLLATE NOCASE, r.title COLLATE NOCASE, r.slug`).bind(...banksAccess.args),
    ])
    return { materials: materials.results as StudyMaterialSummary[], banks: banks.results as StudyMaterialBank[] }
  }

  async material(id: string): Promise<StudyMaterialDraft | null> {
    const access = await this.accessFor('content.read', '1', 'study_materials.collection_id')
    const row = await this.db.prepare(`SELECT ${materialFields}, draft FROM study_materials WHERE id = ? AND ${access.sql}`)
      .bind(id, ...access.args).first<StudyMaterialSummary & { draft: string }>()
    if (!row) return null
    const { draft, ...summary } = row
    return { ...summary, ...JSON.parse(draft) as StudyMaterialInput }
  }

  async saveMaterial(id: string, collectionId: string, input: StudyMaterialInput, revision: number | null) {
    const draft = JSON.stringify(input)
    const banksVisible = `NOT EXISTS (SELECT 1 FROM json_each(?, '$.bankSlugs') bank
      WHERE NOT EXISTS (SELECT 1 FROM catalog_releases r WHERE r.slug = bank.value AND ${collectionStaffAccess('content.read', 'r.collection_id')}))`
    const access = await this.accessFor('content.edit', banksVisible, revision === null ? 'collections.id' : 'study_materials.collection_id')
    const statement = revision === null
      ? this.db.prepare(`INSERT INTO study_materials (id, collection_id, draft)
          SELECT ?, id, ? FROM collections WHERE id = ? AND ${access.sql} ON CONFLICT DO NOTHING`)
        .bind(id, draft, collectionId, ...access.args, draft)
      : this.db.prepare(`UPDATE study_materials SET draft = ?, revision = revision + 1
          WHERE id = ? AND collection_id = ? AND revision = ? AND ${access.sql}`)
        .bind(draft, id, collectionId, revision, ...access.args, draft)
    return this.write(statement, revision === null ? 'material.created' : 'material.updated', id)
  }

  async publishMaterial(id: string, revision: number, withdraw: boolean) {
    const banksVisible = `NOT EXISTS (SELECT 1 FROM json_each(study_materials.draft, '$.bankSlugs') bank
      WHERE NOT EXISTS (SELECT 1 FROM catalog_releases r WHERE r.slug = bank.value AND ${collectionStaffAccess('content.read', 'r.collection_id')}))`
    const access = await this.accessFor('content.publish', withdraw ? '1' : banksVisible, 'study_materials.collection_id')
    const token = newId()
    const material = withdraw ? null : await this.material(id)
    if (!withdraw && (!material || material.revision !== revision)) return false
    const update = withdraw
      ? this.db.prepare(`UPDATE study_materials SET publication = NULL, published_revision = NULL, write_token = ?
          WHERE id = ? AND revision = ? AND published_revision IS NOT NULL AND ${access.sql}`)
      : this.db.prepare(`UPDATE study_materials SET publication = draft, published_revision = revision, write_token = ?
          WHERE id = ? AND revision = ? AND published_revision IS NOT revision AND ${access.sql}`)
    const passages = material ? materialPassages(material) : []
    if (material && !passages.length) return false
    const [updated] = await this.db.batch([
      update.bind(token, id, revision, ...access.args),
      this.audit(withdraw ? 'material.withdrawn' : 'material.published', id, String(revision)),
      ...replaceMaterialPassages(this.db, id, material ? revision : null, passages,
        'EXISTS (SELECT 1 FROM study_materials WHERE id = ? AND write_token = ?)', [id, token]),
    ])
    return updated.meta.changes === 1
  }
}
