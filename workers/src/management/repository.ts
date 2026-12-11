import { learnerPermissions, managerPermissions, newId, pageLimits, type CollectionPreview, type CollectionPreviewChoices, type PreviewChoice, type PreviewItem, type AccountAccessChange, type AccountLink, type AccountStatus, type Invitation, type InvitationInput, type RecoveryRequest, type AccountPermission, type AuditAction, type AuditEvent, type GroupPolicyChange, type ResourceSummary, type SavedExam, type AccountRole, type CollectionDelegation, type GroupDelegation, type LearnerGroup, type LearnerPermission, type ManagedAccount, type ManagedCollection, type ManagedGroupMember, type ResourceDraft, type MaterialDocument, type StudyMaterialBank, type StudyMaterialDraft, type StudyMaterialInput, type StudyMaterialSummary, type ExamDraft, type ExamInput, type ExamSetChoice, type ExamSummary } from '@testready/shared'
import { collectionDelegations, grantColumns, groupDelegations, managerGrants } from '../platform/staff-grants'
import { auditDetailSql, auditSql, type AuditChange } from '../platform/audit'
import { issueLinkStatement, newLinkToken } from '../platform/account-links'
import { pageOf } from '../platform/http'
import { AccountRepository } from '../platform/request'
import { collectionStaffAccess, groupStaffAccess, liveAccount, ownerRole, siteStaffAccess } from '../platform/access-sql'
import { collectionOperations, groupOperations, hasOperation, staffOperations, type CollectionOperation, type GroupOperation, type StaffOperation } from '../platform/policy'
import { materialPassages } from '../catalog/material-text'
import { replaceMaterialPassages } from '../catalog/materials'
import { latestRelease } from '../catalog/repository'
import { examQuestionCount, examSections } from '../practice/exams'

type CollectionInput = Pick<ManagedCollection, 'title' | 'audience' | 'groupIds'>
type ExamRow = Omit<ExamSummary, 'title' | 'minutes' | 'passPercent'> & { draft: string }
type DraftInput = Pick<ResourceDraft, 'collectionId' | 'title'> & { questions: string }
type DraftRow = Omit<ResourceDraft, 'questions'> & { questions: string }
type CollectionRow = Omit<ManagedCollection, 'groupIds' | 'hasPublishedContent'> & { groupIds: string | null; hasPublishedContent: number }
type AccountRow = Omit<ManagedAccount, 'groupIds' | 'permissions' | 'groupDelegations' | 'collectionDelegations'> & {
  groupIds: string | null; permissions: string | null; globalGrants: string | null; scopedGrants: string | null; collectionGrants: string | null
}
type GroupRow = Omit<LearnerGroup, 'permissions' | 'hasAiAssignment'> & { permissions: string | null; hasAiAssignment: number }
type AccessScope = StaffOperation | 'owner' | { operation: GroupOperation; groupId: string }

const resourceFields = 'id, collection_id AS collectionId, title, revision, published_revision AS publishedRevision'
const materialFields = "id, collection_id AS collectionId, json_extract(draft, '$.title') AS title, revision, published_revision AS publishedRevision"
/** A collection can be published once it has a practice release, a published study material or a published staff learning. */
const publishedContentExists = (collection: string) => `(EXISTS (SELECT 1 FROM catalog_releases WHERE collection_id = ${collection})
  OR EXISTS (SELECT 1 FROM study_materials WHERE collection_id = ${collection} AND published_revision IS NOT NULL)
  OR EXISTS (SELECT 1 FROM learnings WHERE collection_id = ${collection} AND owner_id IS NULL AND published_revision IS NOT NULL))`
const groupsExist = '(SELECT COUNT(*) FROM learner_groups WHERE id IN (SELECT value FROM json_each(?))) = ?'
const viewer = `WITH viewer AS (SELECT u.id, u.role FROM users u WHERE u.id = ? AND ${liveAccount('u.id')})`
/**
 * The collections `where` selects that the viewer (bound as the account and its session) may read, as the workspace lists
 * them: a collection's groups only when the viewer can see every one of them.
 */
const managedCollections = (where: string) => `${viewer} SELECT c.id, c.title, c.audience, c.revision,
  ${publishedContentExists('c.id')} AS hasPublishedContent,
  CASE WHEN c.archived_at IS NOT NULL THEN 'archived' WHEN c.published_at IS NOT NULL THEN 'published' ELSE 'draft' END AS status,
  CASE WHEN NOT EXISTS (SELECT 1 FROM collection_groups cg WHERE cg.collection_id = c.id AND NOT ${groupStaffAccess('groups.read', 'cg.group_id')})
    THEN (SELECT json_group_array(group_id) FROM collection_groups WHERE collection_id = c.id) ELSE NULL END AS groupIds
  FROM collections c CROSS JOIN viewer actor
  WHERE ${collectionStaffAccess('content.read', 'c.id')} AND ${where}
  ORDER BY c.title COLLATE NOCASE, c.id`
const managedCollection = (row: CollectionRow): ManagedCollection => ({
  ...row, groupIds: row.groupIds === null ? null : JSON.parse(row.groupIds), hasPublishedContent: row.hasPublishedContent === 1,
})
/**
 * The current name of the content audit entry `a` changed, by the kind its action names, when the reader (`actor`) may
 * read the content of its collection: null for other targets and for content since deleted. A guide is named by its
 * learning, and only staff learnings are audited.
 */
const auditTargetName = (a: string) => {
  const named = (name: string, from: string, collection: string) =>
    `(SELECT ${name} FROM ${from} WHERE item.id = ${a}.target_id AND ${collectionStaffAccess('content.read', collection)})`
  const learning = named("json_extract(item.draft, '$.title')", 'learnings item', 'item.collection_id')
  const inLearning = (table: string) => named("json_extract(item.draft, '$.title')", `${table} item JOIN learnings g ON g.id = item.learning_id`, 'g.collection_id')
  return `CASE substr(${a}.action, 1, instr(${a}.action, '.') - 1)
    WHEN 'collection' THEN ${named('item.title', 'collections item', 'item.id')}
    WHEN 'resource' THEN ${named('item.title', 'resource_drafts item', 'item.collection_id')}
    WHEN 'material' THEN ${named("json_extract(item.draft, '$.title')", 'study_materials item', 'item.collection_id')}
    WHEN 'exam' THEN ${named("json_extract(item.draft, '$.title')", 'collection_exams item', 'item.collection_id')}
    WHEN 'learning' THEN ${learning} WHEN 'guide' THEN ${learning}
    WHEN 'module' THEN ${inLearning('learning_modules')} WHEN 'lecture' THEN ${inLearning('learning_lectures')} END`
}
const materialDraft = ({ draft, ...summary }: StudyMaterialSummary & { draft: string }): StudyMaterialDraft =>
  ({ ...summary, ...JSON.parse(draft) as StudyMaterialInput })
const examDraft = ({ draft, ...summary }: ExamRow): SavedExam => ({ ...summary, ...JSON.parse(draft) as ExamInput })
const examFields = `collection_exams.id, collection_exams.collection_id AS collectionId, collection_exams.draft,
  collection_exams.revision, collection_exams.published_revision AS publishedRevision,
  ${examQuestionCount('collection_exams.draft', 'collection_exams.collection_id')} AS questionCount`
/** Whether every section of exam terms `terms` draws from a released practice set of collection `collection`. */
const sectionsReleased = (terms: string, collection: string) =>
  `(SELECT COUNT(*) FROM ${examSections(terms, collection)}) = json_array_length(${terms}, '$.sections')`
/**
 * Whether a preview item of kind `kind` and id `id` (SQL expressions) is content of collection `collection`: a practice set
 * by slug, an exam, a study material, or a module of a staff learning.
 */
const previewTarget = (kind: string, id: string, collection: string) => `CASE ${kind}
  WHEN 'practice_set' THEN EXISTS (SELECT 1 FROM resource_drafts target WHERE target.id = ${id} AND target.collection_id = ${collection})
  WHEN 'exam' THEN EXISTS (SELECT 1 FROM collection_exams target WHERE target.id = ${id} AND target.collection_id = ${collection})
  WHEN 'material' THEN EXISTS (SELECT 1 FROM study_materials target WHERE target.id = ${id} AND target.collection_id = ${collection})
  WHEN 'module' THEN EXISTS (SELECT 1 FROM learning_modules target JOIN learnings staff ON staff.id = target.learning_id
    WHERE target.id = ${id} AND staff.collection_id = ${collection} AND staff.owner_id IS NULL)
  ELSE 0 END`
/** Collection `c`'s preview as the viewer (`actor`) reads it: its groups only when the viewer can see every one of them. */
const previewFields = `CASE WHEN NOT EXISTS (SELECT 1 FROM collection_preview_groups pg WHERE pg.collection_id = c.id
    AND NOT ${groupStaffAccess('groups.read', 'pg.group_id')})
  THEN (SELECT json_group_array(group_id ORDER BY group_id) FROM collection_preview_groups WHERE collection_id = c.id) ELSE NULL END AS groupIds,
  (SELECT json_group_array(json_object('kind', item.kind, 'id', item.item_id) ORDER BY item.kind, item.item_id) FROM collection_preview_items item
    WHERE item.collection_id = c.id AND ${previewTarget('item.kind', 'item.item_id', 'c.id')}) AS items`
type PreviewRow = { groupIds: string | null; items: string }
const collectionPreview = (row: PreviewRow): CollectionPreview =>
  ({ groupIds: row.groupIds === null ? null : JSON.parse(row.groupIds) as string[], items: JSON.parse(row.items) as PreviewItem[] })
type ChoiceRow = Omit<PreviewChoice, 'published'> & { published: number }
const previewChoice = ({ published, ...choice }: ChoiceRow): PreviewChoice => ({ ...choice, published: published === 1 })
/** Whether the actor may read every practice set that material draft `draft` (a SQL expression) cites as a question bank. */
const banksReadable = (draft: string) => `NOT EXISTS (SELECT 1 FROM json_each(${draft}, '$.bankSlugs') bank
  WHERE NOT EXISTS (SELECT 1 FROM catalog_releases r WHERE r.slug = bank.value AND ${collectionStaffAccess('content.read', 'r.collection_id')}))`
/** The audit actions that remove an account, whose detail records its name and email. */
const removedAccountActions = "('account.deleted', 'account.invitation_revoked')"
const manageableAccount = `target.id <> actor.id AND (target.role = 'learner' OR (${ownerRole} AND target.role = 'manager'))`
/** Accounts staff can enroll in groups: invited and active ones, not suspended. */
const enrollableAccount = (account: string) => `${account}.status IN ('invited', 'active')`

export class ManagementRepository extends AccountRepository {
  private async accessFor(scope: AccessScope, condition = '1', collection?: string) {
    const access = scope === 'owner' ? ownerRole : typeof scope === 'string'
      ? collection && hasOperation(collectionOperations, scope) ? collectionStaffAccess(collectionOperations[scope], collection) : siteStaffAccess(staffOperations[scope])
      : groupStaffAccess(groupOperations[scope.operation], '?')
    return {
      sql: liveAccount('?', `(${access}) AND (${condition})`),
      args: [this.actor, await this.session, ...(typeof scope === 'object' ? [scope.groupId] : [])],
    }
  }

  async workspace() {
    const session = await this.session
    const groupVisible = (groupId: string) => groupStaffAccess('groups.read', groupId)
    const policyVisible = groupStaffAccess('groups.policy.read', 'g.id')
    const [groups, collections] = await this.db.batch<GroupRow | CollectionRow>([
      this.db.prepare(`${viewer} SELECT g.id, g.name,
        EXISTS (SELECT 1 FROM hosted_ai_group_routes route WHERE route.group_id = g.id) AS hasAiAssignment,
        CASE WHEN ${policyVisible} THEN g.permissions ELSE NULL END AS permissions,
        CASE WHEN ${policyVisible} THEN g.permission_revision ELSE NULL END AS permissionRevision
        FROM learner_groups g CROSS JOIN viewer actor
        WHERE ${groupVisible('g.id')} ORDER BY g.name COLLATE NOCASE, g.id`).bind(this.actor, session),
      this.db.prepare(managedCollections('1')).bind(this.actor, session),
    ])
    return {
      groups: (groups.results as GroupRow[]).map(row => ({ ...row, hasAiAssignment: row.hasAiAssignment === 1, permissions: row.permissions === null ? null : JSON.parse(row.permissions) })),
      collections: (collections.results as CollectionRow[]).map(managedCollection),
    }
  }

  /**
   * The accounts `where` selects (SQL over the `?` arguments in `args`, reading the account as `u`) in the directory's
   * projection: memberships, grants and delegations only for staff who may read them.
   */
  private async directory(where: string, args: readonly unknown[], limit: number) {
    const memberships = siteStaffAccess('groups.members.read')
    const grants = siteStaffAccess('accounts.grants.read')
    const { results } = await this.db.prepare(`
      ${viewer}
      SELECT u.id, u.name, u.email, u.role, u.status,
        (SELECT expires_at FROM account_links WHERE user_id = u.id AND expires_at > ?) AS linkExpiresAt,
        CASE WHEN ${memberships} THEN (SELECT json_group_array(group_id) FROM group_members WHERE user_id = u.id) END AS groupIds,
        CASE WHEN ${grants} THEN u.access_revision END AS accessRevision,
        CASE WHEN ${grants} THEN (SELECT json_group_array(permission) FROM account_permissions WHERE user_id = u.id) END AS permissions,
        CASE WHEN ${grants} THEN ${grantColumns.global('u.id')} END AS globalGrants,
        CASE WHEN ${grants} THEN ${grantColumns.groups('u.id')} END AS scopedGrants,
        CASE WHEN ${ownerRole} THEN ${grantColumns.collections('u.id')} END AS collectionGrants
      FROM users u CROSS JOIN viewer actor
      WHERE ${siteStaffAccess(staffOperations['directory.read'])} AND ${where}
      ORDER BY u.id LIMIT ?
    `).bind(this.actor, await this.session, Date.now(), ...args, limit).all<AccountRow>()
    return results.map(({ permissions, globalGrants, scopedGrants, collectionGrants, ...row }): ManagedAccount => {
      const personal: string[] = permissions === null ? [] : JSON.parse(permissions)
      return {
        ...row,
        groupIds: row.groupIds === null ? null : JSON.parse(row.groupIds),
        permissions: permissions === null ? null : [
          ...learnerPermissions.filter(permission => personal.includes(permission)),
          ...managerGrants(row.role, globalGrants!),
        ],
        groupDelegations: scopedGrants === null ? null : groupDelegations(row.role, scopedGrants),
        collectionDelegations: collectionGrants === null ? null : collectionDelegations(row.role, collectionGrants),
      }
    })
  }

  /** A page of the account directory after id `after`, matching `query` in an id, name or email, and `status` when given. */
  async accounts(query: string, after: string, status: AccountStatus | null) {
    const rows = await this.directory(`u.id > ? AND (instr(u.id, ?) > 0 OR instr(lower(u.name), lower(?)) > 0 OR instr(lower(u.email), lower(?)) > 0)
      AND (? IS NULL OR u.status = ?)`, [after, query, query, query, status, status], pageLimits.accounts + 1)
    const { page, last } = pageOf(rows, pageLimits.accounts)
    return { accounts: page, nextCursor: last?.id ?? null }
  }

  /**
   * Invites a person: creates an invited account, puts it in the groups of the invitation, and issues its invitation link,
   * with their audit entries, in one batch. Placing the account in a group needs the actor's enrollment authority there.
   * The invitation, or null when the actor may not make it; `email_taken` when another account has the email.
   */
  async invite({ name, email, groupIds }: InvitationInput, origin: string): Promise<Invitation | null | 'email_taken'> {
    const id = newId()
    const groups = JSON.stringify(groupIds)
    const enrollable = `${groupsExist} AND NOT EXISTS (SELECT 1 FROM json_each(?) g WHERE NOT ${groupStaffAccess('groups.members.write', 'g.value')})`
    const access = await this.accessFor('account.invite', enrollable)
    const created = 'EXISTS (SELECT 1 FROM users WHERE id = ?)'
    const emailTaken = 'EXISTS (SELECT 1 FROM users WHERE email = ? COLLATE NOCASE)'
    const { url, tokenDigest } = await newLinkToken(origin)
    const [, , issued] = await this.db.batch<{ expiresAt: number }>([
      this.db.prepare(`INSERT INTO users (id, name, email) SELECT ?, ?, ? WHERE NOT ${emailTaken} AND ${access.sql}`)
        .bind(id, name, email, email, ...access.args, groups, groupIds.length, groups),
      this.db.prepare(`INSERT INTO group_members (group_id, user_id) SELECT value, ? FROM json_each(?) WHERE ${created}`).bind(id, groups, id),
      issueLinkStatement(this.db, tokenDigest, 'u', 'users u', 'u.id = ?', [id]),
      await this.audit({ action: 'account.invited', target: id, detail: { name, email } }, { sql: created, args: [id] }),
      await this.audit({ action: 'group.member_added', target: id, detail: auditDetailSql<'group.member_added'>({ groupId: 'g.value' }) },
        { from: 'json_each(?1) g', sql: 'EXISTS (SELECT 1 FROM users WHERE id = ?2)', args: [groups, id] }),
    ])
    const link = issued!.results[0]
    if (!link) return await this.db.prepare(`SELECT ${emailTaken} AS taken`).bind(email).first<number>('taken') ? 'email_taken' : null
    const [account] = await this.directory('u.id = ?', [id], 1)
    return { account: account!, link: { url, expiresAt: link.expiresAt } }
  }

  /** Issues invited account `id` a new invitation link, replacing its previous one; the link, or null when it may not. */
  async renewInvitation(id: string, origin: string) {
    const access = await this.accessFor('account.invite', `${manageableAccount} AND target.status = 'invited'`)
    const { url, tokenDigest } = await newLinkToken(origin)
    const [issued] = await this.db.batch<{ expiresAt: number }>([
      issueLinkStatement(this.db, tokenDigest, 'target', 'users target', `target.id = ? AND ${access.sql}`, [id, ...access.args]),
      await this.audit({ action: 'account.link_issued', target: id, detail: { purpose: 'invitation' } }),
    ])
    const link = issued!.results[0]
    return link ? { url, expiresAt: link.expiresAt } satisfies AccountLink : null
  }

  /**
   * Issues active account `id` a recovery link, replacing its previous one, after removing every passkey and linked
   * identity of the account and ending its sessions when `removeSignInMethods`, all in one batch. The link, or null when
   * the account is not active or the actor may not recover it.
   */
  async recover(id: string, { removeSignInMethods }: RecoveryRequest, origin: string) {
    const access = await this.accessFor('account.recover', `${manageableAccount} AND target.status = 'active'`)
    const controlled = `EXISTS (SELECT 1 FROM users target WHERE target.id = ? AND ${access.sql})`
    const removal = removeSignInMethods ? [
      await this.audit({ action: 'account.sign_in_methods_removed', target: id }, { from: 'users target', sql: `target.id = ? AND ${access.sql}`, args: [id, ...access.args] }),
      ...['passkeys', 'auth_identities', 'sessions'].map(table =>
        this.db.prepare(`DELETE FROM ${table} WHERE user_id = ? AND ${controlled}`).bind(id, id, ...access.args)),
    ] : []
    const { url, tokenDigest } = await newLinkToken(origin)
    const results = await this.db.batch<{ expiresAt: number }>([
      ...removal,
      issueLinkStatement(this.db, tokenDigest, 'target', 'users target', `target.id = ? AND ${access.sql}`, [id, ...access.args]),
      await this.audit({ action: 'account.link_issued', target: id, detail: { purpose: 'recovery' } }),
    ])
    const link = results[removal.length]!.results[0]
    return link ? { url, expiresAt: link.expiresAt } satisfies AccountLink : null
  }

  /** Revokes the invitation of invited account `id` by deleting the account, which has nothing of its own yet. */
  async revokeInvitation(id: string) {
    const access = await this.accessFor('account.invite', `${manageableAccount} AND target.status = 'invited'`)
    const [, deleted] = await this.db.batch([
      await this.audit({ action: 'account.invitation_revoked', target: auditSql('target.id'),
        detail: auditDetailSql<'account.invitation_revoked'>({ name: 'target.name', email: 'target.email' }) },
      { from: 'users target', sql: `target.id = ? AND ${access.sql}`, args: [id, ...access.args] }),
      this.db.prepare("DELETE FROM users WHERE id = ? AND status = 'invited' AND changes() = 1").bind(id),
    ])
    return deleted!.meta.changes > 0
  }

  async auditLog() {
    const access = await this.accessFor('audit.read', `a.action != 'practice_tutor.report_read' OR ${ownerRole}`)
    // An account deleted since, or an invitation revoked, is named by what its deletion recorded.
    const recorded = (field: 'name' | 'email', account: string, row: string) => `COALESCE(${row}.${field}, (SELECT json_extract(gone.detail, '$.${field}')
      FROM manager_audit gone WHERE gone.action IN ${removedAccountActions} AND gone.target_id = ${account}))`
    const { results } = await this.db.prepare(`
      ${viewer}
      SELECT a.id, a.actor_id AS actorId, ${recorded('name', 'a.actor_id', 'u')} AS actorName, ${recorded('email', 'a.actor_id', 'u')} AS actorEmail,
        a.agent_name AS agentName, a.action, a.target_id AS targetId, ${recorded('email', 'a.target_id', 't')} AS targetEmail,
        COALESCE(${auditTargetName('a')}, ${recorded('name', 'a.target_id', 't')}) AS targetName, a.detail,
        a.created_at AS createdAt
      FROM manager_audit a CROSS JOIN viewer actor LEFT JOIN users u ON u.id = a.actor_id LEFT JOIN users t ON t.id = a.target_id
      WHERE ${access.sql} ORDER BY a.id DESC LIMIT ?
    `).bind(this.actor, await this.session, ...access.args, pageLimits.auditEvents).all<Omit<AuditEvent, 'detail'> & { detail: string | null }>()
    return results.map(({ detail, ...event }) => ({ ...event, detail: detail === null ? null : JSON.parse(detail) }) as AuditEvent)
  }

  /** Runs `statement` and, when it changed rows, the audit entry for `change`; whether it changed rows. */
  private async write<A extends AuditAction>(statement: D1PreparedStatement, change: AuditChange<A>) {
    const [updated] = await this.db.batch([statement, await this.audit(change)])
    return updated.meta.changes > 0
  }

  /** `write` for a statement that returns the row it changes: that row, or null when it changed none. */
  private async saved<T, A extends AuditAction>(statement: D1PreparedStatement, change: AuditChange<A>) {
    const [updated] = await this.db.batch<T>([statement, await this.audit(change)])
    return updated!.results[0] ?? null
  }

  async createGroup(id: string, name: string) {
    const access = await this.accessFor('group.create')
    return this.write(this.db.prepare(`INSERT INTO learner_groups (id, name, permissions)
      SELECT ?, ?, ? WHERE ${access.sql} ON CONFLICT DO NOTHING`)
      .bind(id, name, '[]', ...access.args), { action: 'group.created', target: id, detail: { name } })
  }

  /** Replaces a group's learner permissions at `revision`; the group's new permission revision, or null. */
  async setGroupPermissions(id: string, permissions: LearnerPermission[], revision: number) {
    const access = await this.accessFor('owner')
    return this.saved<GroupPolicyChange, 'group.permissions_changed'>(this.db.prepare(`
      UPDATE learner_groups SET permissions = ?, permission_revision = permission_revision + 1
      WHERE id = ? AND permission_revision = ? AND ${access.sql} RETURNING permission_revision AS permissionRevision
    `).bind(JSON.stringify(permissions), id, revision, ...access.args),
    { action: 'group.permissions_changed', target: id, detail: { permissions } })
  }

  async renameGroup(groupId: string, expectedName: string, name: string) {
    const scope = await this.accessFor({ operation: 'group.write', groupId })
    return this.write(this.db.prepare(`UPDATE learner_groups SET name = ?
      WHERE id = ? AND name = ? AND name <> ? AND ${scope.sql}
        AND NOT EXISTS (SELECT 1 FROM learner_groups WHERE name = ? COLLATE NOCASE AND id <> ?)`)
      .bind(name, groupId, expectedName, name, ...scope.args, name, groupId), { action: 'group.renamed', target: groupId, detail: { name } })
  }

  async deleteGroup(groupId: string) {
    const scope = await this.accessFor({ operation: 'group.write', groupId })
    // Authorize and capture the current name before the delete cascades to the actor's group delegation.
    const [, deleted] = await this.db.batch([
      await this.audit({ action: 'group.deleted', target: auditSql('g.id'), detail: auditDetailSql<'group.deleted'>({ name: 'g.name' }) },
        { from: 'learner_groups g', sql: `g.id = ? AND ${scope.sql}`, args: [groupId, ...scope.args] }),
      this.db.prepare('DELETE FROM learner_groups WHERE id = ? AND changes() = 1 RETURNING id').bind(groupId),
    ])
    return deleted.results.length === 1
  }

  async members(groupId: string, after: string) {
    const access = await this.accessFor({ operation: 'group.roster', groupId })
    const { results } = await this.db.prepare(`
      SELECT u.id, u.name, u.email, u.role FROM group_members m JOIN users u ON u.id = m.user_id
      WHERE m.group_id = ? AND u.id > ? AND ${access.sql}
      ORDER BY u.id LIMIT ?
    `).bind(groupId, after, ...access.args, pageLimits.groupMembers + 1).all<ManagedGroupMember>()
    const { page, last } = pageOf(results, pageLimits.groupMembers)
    return { members: page, nextCursor: last?.id ?? null }
  }

  async membership(groupId: string, userId: string, joined: boolean) {
    const scope = await this.accessFor({ operation: 'group.enroll', groupId },
      `EXISTS (SELECT 1 FROM users target WHERE target.id = ? AND ${manageableAccount})`)
    const args = [...scope.args, userId]
    const statement = joined
      ? this.db.prepare(`INSERT INTO group_members (group_id, user_id)
          SELECT g.id, u.id FROM learner_groups g, users u WHERE g.id = ? AND u.id = ?
            AND ${enrollableAccount('u')} AND ${scope.sql}
          ON CONFLICT DO NOTHING`).bind(groupId, userId, ...args)
      : this.db.prepare(`DELETE FROM group_members WHERE group_id = ? AND user_id = ?
          AND ${scope.sql}`).bind(groupId, userId, ...args)
    return this.write(statement, { action: joined ? 'group.member_added' : 'group.member_removed', target: userId, detail: { groupId } })
  }

  /** Adds the one matching account; `member` when it already belongs to the group, `false` when none matches. */
  async enrollMember(groupId: string, emailOrId: string): Promise<'added' | 'member' | false> {
    const scope = await this.accessFor({ operation: 'group.enroll', groupId }, manageableAccount)
    const eligible = `SELECT target.id FROM users target
      WHERE (target.id = ? OR target.email = ? COLLATE NOCASE)
        AND ${enrollableAccount('target')} AND ${scope.sql}`
    const selection = `WITH matches AS (${eligible} LIMIT 2),
      selected AS (SELECT id FROM matches WHERE (SELECT COUNT(*) FROM matches) = 1)`
    const args = [emailOrId, emailOrId, ...scope.args]
    const [updated] = await this.db.batch([
      this.db.prepare(`${selection}
        INSERT INTO group_members (group_id, user_id)
        SELECT g.id, selected.id FROM learner_groups g CROSS JOIN selected WHERE g.id = ?
        ON CONFLICT DO NOTHING`).bind(...args, groupId),
      await this.audit({ action: 'group.member_added', target: auditSql('m.user_id'), detail: { groupId } },
        { from: 'group_members m', sql: 'm.group_id = ?1 AND changes() = 1 AND m.rowid = last_insert_rowid()', args: [groupId] }),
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

  async accountStatus(id: string, suspended: boolean) {
    const [from, to] = suspended ? ['active', 'suspended'] : ['suspended', 'active']
    const access = await this.accessFor('account.status', manageableAccount)
    const [updated] = await this.db.batch([
      this.db.prepare(`UPDATE users AS target SET status = ? WHERE id = ? AND status = ? AND ${access.sql}`).bind(to, id, from, ...access.args),
      await this.audit({ action: suspended ? 'account.suspended' : 'account.reactivated', target: id }),
      this.db.prepare(`DELETE FROM sessions WHERE user_id = ? AND ? = 1 AND changes() > 0`).bind(id, Number(suspended)),
    ])
    return updated.meta.changes === 1
  }

  async revokeSessions(id: string) {
    const access = await this.accessFor('account.revoke',
      `EXISTS (SELECT 1 FROM users target WHERE target.id = sessions.user_id AND ${manageableAccount})`)
    return this.write(this.db.prepare(`DELETE FROM sessions WHERE user_id = ? AND ${access.sql}`)
      .bind(id, ...access.args), { action: 'account.sessions_revoked', target: id })
  }

  /**
   * Deletes a learner or manager account and, through the schema's cascades, everything it owns: sign-ins and sessions,
   * grants and memberships, practice, learning, tutor records and saved conversations. Owners and the actor are kept.
   */
  async deleteAccount(id: string) {
    const access = await this.accessFor('owner', "target.id <> actor.id AND target.role <> 'owner'")
    // Authorize and record who the account was before the delete removes it.
    const [, deleted] = await this.db.batch([
      await this.audit({ action: 'account.deleted', target: auditSql('target.id'),
        detail: auditDetailSql<'account.deleted'>({ name: 'target.name', email: 'target.email', role: 'target.role' }) },
      { from: 'users target', sql: `target.id = ? AND ${access.sql}`, args: [id, ...access.args] }),
      this.db.prepare('DELETE FROM users WHERE id = ? AND changes() = 1').bind(id),
    ])
    // D1 counts the rows the delete cascades to as well.
    return deleted!.meta.changes > 0
  }

  /** Whether the owner can see the account, to tell a protected account from a missing one. */
  async accountExists(id: string) {
    const access = await this.accessFor('owner')
    return !!await this.db.prepare(`SELECT 1 FROM users target WHERE target.id = ? AND ${access.sql}`).bind(id, ...access.args).first()
  }

  /** Makes an account a manager or a learner at access revision `revision`; its new access revision, or null. */
  async accountRole(id: string, role: Exclude<AccountRole, 'owner'>, revision: number) {
    const access = await this.accessFor('owner')
    const token = newId()
    const demoted = `EXISTS (SELECT 1 FROM users WHERE id = ? AND access_write_token = ? AND role = 'learner')`
    const [updated] = await this.db.batch<AccountAccessChange>([
      this.db.prepare(`UPDATE users SET role = ?, access_revision = access_revision + 1, access_write_token = ?
        WHERE id = ? AND access_revision = ? AND role <> 'owner' AND role <> ? AND ${access.sql} RETURNING access_revision AS accessRevision`)
        .bind(role, token, id, revision, role, ...access.args),
      await this.audit({ action: 'account.role_changed', target: id, detail: { role } }),
      this.db.prepare(`DELETE FROM management_grants WHERE user_id = ? AND ${demoted}`).bind(id, id, token),
      this.db.prepare(`DELETE FROM collection_management_grants WHERE user_id = ? AND ${demoted}`).bind(id, id, token),
    ])
    return updated!.results[0] ?? null
  }

  private async replaceAccountAccess<A extends AuditAction>(
    id: string, revision: number, change: AuditChange<A>, condition: string, args: (string | number)[],
    statements: (applied: string, args: [string, string]) => D1PreparedStatement[],
  ) {
    const token = newId()
    const applied = 'EXISTS (SELECT 1 FROM users WHERE id = ? AND access_write_token = ?)'
    const appliedArgs: [string, string] = [id, token]
    // Authorize and advance the revision once. Only this batch can match its write token.
    const [updated] = await this.db.batch<AccountAccessChange>([
      this.db.prepare(`UPDATE users SET access_revision = access_revision + 1, access_write_token = ?
        WHERE id = ? AND access_revision = ? AND ${condition} RETURNING access_revision AS accessRevision`).bind(token, id, revision, ...args),
      ...statements(applied, appliedArgs),
      await this.audit(change, { sql: applied, args: appliedArgs }),
    ])
    return updated!.results[0] ?? null
  }

  async setPermissions(id: string, permissions: AccountPermission[], revision: number) {
    const staff = managerPermissions.filter(permission => permissions.includes(permission))
    const learning = learnerPermissions.filter(permission => permissions.includes(permission))
    const access = await this.accessFor('owner')
    const condition = `role <> 'owner' AND (? = 0 OR role = 'manager') AND ${access.sql}`
    return this.replaceAccountAccess(id, revision, { action: 'account.permissions_changed', target: id, detail: { permissions } },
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
    return this.replaceAccountAccess(id, revision, { action: 'account.group_delegation_changed', target: id, detail: delegation }, condition,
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
    return this.replaceAccountAccess(id, revision, { action: 'account.collection_delegation_changed', target: id, detail: delegation },
      condition, [...access.args, collectionId], (applied, args) => [
        this.db.prepare(`DELETE FROM collection_management_grants WHERE user_id = ? AND collection_id = ? AND ${applied}`)
          .bind(id, collectionId, ...args),
        this.db.prepare(`INSERT INTO collection_management_grants (user_id, collection_id, permission)
          SELECT ?, ?, value FROM json_each(?) WHERE ${applied}`).bind(id, collectionId, JSON.stringify(permissions), ...args),
      ])
  }

  /** Creates a collection or saves it at `revision`; the collection as the workspace lists it, or null. */
  async saveCollection(id: string, input: CollectionInput, revision: number | null): Promise<ManagedCollection | null> {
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
    const [updated, , , , collection] = await this.db.batch([
      statement,
      await this.audit({ action: revision === null ? 'collection.created' : 'collection.updated', target: id,
        detail: auditDetailSql<'collection.updated'>({
          audience: 'c.audience',
          addedGroupIds: `(SELECT json_group_array(value) FROM json_each(?1) incoming
            WHERE NOT EXISTS (SELECT 1 FROM collection_groups old WHERE old.collection_id = c.id AND old.group_id = incoming.value))`,
          removedGroupIds: `(SELECT json_group_array(group_id) FROM collection_groups old WHERE old.collection_id = c.id AND ?1 IS NOT NULL
            AND NOT EXISTS (SELECT 1 FROM json_each(?1) incoming WHERE incoming.value = old.group_id))`,
        }) },
      { from: 'collections c', sql: 'c.id = ?2 AND c.write_token = ?3', args: [input.groupIds === null ? null : groups, id, token] }),
      this.db.prepare(`DELETE FROM collection_groups WHERE collection_id = ? AND ? IS NOT NULL AND EXISTS
        (SELECT 1 FROM collections WHERE id = ? AND write_token = ?)`).bind(id, input.groupIds === null ? null : groups, id, token),
      this.db.prepare(`INSERT INTO collection_groups (collection_id, group_id)
        SELECT c.id, j.value FROM collections c, json_each(?) j WHERE c.id = ? AND c.write_token = ? AND ? IS NOT NULL`)
        .bind(groups, id, token, input.groupIds === null ? null : groups),
      this.db.prepare(managedCollections('c.id = ? AND c.write_token = ?')).bind(this.actor, await this.session, id, token),
    ])
    const saved = updated!.meta.changes === 1 ? collection!.results[0] as CollectionRow | undefined : undefined
    return saved ? managedCollection(saved) : null
  }

  /**
   * A collection's preview and the content it can offer, for staff who read the collection's content: its practice sets,
   * exams and materials, and its staff learnings with their modules (own learnings are their owners' alone), by their
   * staff titles. Null out of reach.
   */
  async collectionPreview(id: string): Promise<{ preview: CollectionPreview; choices: CollectionPreviewChoices } | null> {
    const session = await this.session
    const readable = (collection: string) => collectionStaffAccess('content.read', collection)
    /** The rows of `from` (a table and its alias) in the collection, which `collection` names, by title. */
    const choices = (columns: string, from: string, collection: string, where = '1') =>
      this.db.prepare(`${viewer} SELECT ${columns} FROM ${from} CROSS JOIN viewer actor
        WHERE ${collection} = ? AND ${where} AND ${readable(collection)}
        ORDER BY title COLLATE NOCASE, ${from.split(' ')[1]}.id`).bind(this.actor, session, id)
    const [preview, practiceSets, exams, materials, learnings] = await this.db.batch<PreviewRow | ChoiceRow | ChoiceRow & { modules: string }>([
      this.db.prepare(`${viewer} SELECT ${previewFields} FROM collections c CROSS JOIN viewer actor WHERE c.id = ? AND ${readable('c.id')}`)
        .bind(this.actor, session, id),
      choices('d.id, d.title, d.published_revision IS NOT NULL AS published', 'resource_drafts d', 'd.collection_id'),
      choices("e.id, json_extract(e.draft, '$.title') AS title, e.published_revision IS NOT NULL AS published", 'collection_exams e', 'e.collection_id'),
      choices("m.id, json_extract(m.draft, '$.title') AS title, m.published_revision IS NOT NULL AS published", 'study_materials m', 'm.collection_id'),
      choices(`g.id, json_extract(g.draft, '$.title') AS title, g.published_revision IS NOT NULL AS published,
        (SELECT json_group_array(json_object('id', m.id, 'title', json_extract(m.draft, '$.title'), 'published', m.published_revision IS NOT NULL)
          ORDER BY json_extract(m.draft, '$.position'), m.id) FROM learning_modules m WHERE m.learning_id = g.id) AS modules`,
      'learnings g', 'g.collection_id', 'g.owner_id IS NULL'),
    ])
    const row = preview!.results[0] as PreviewRow | undefined
    if (!row) return null
    return {
      preview: collectionPreview(row),
      choices: {
        practiceSets: (practiceSets!.results as ChoiceRow[]).map(previewChoice),
        exams: (exams!.results as ChoiceRow[]).map(previewChoice),
        materials: (materials!.results as ChoiceRow[]).map(previewChoice),
        learnings: (learnings!.results as (ChoiceRow & { modules: string })[]).map(({ modules, ...learning }) =>
          ({ ...previewChoice(learning), modules: (JSON.parse(modules) as ChoiceRow[]).map(previewChoice) })),
      },
    }
  }

  /**
   * Replaces a collection's preview groups and items at the collection's `revision`, for staff who edit its audience and
   * can see every group of the current and the requested preview; every item must be content of the collection. The
   * collection as the workspace lists it with its preview, or null.
   */
  async saveCollectionPreview(id: string, input: { groupIds: string[]; items: PreviewItem[] }, revision: number) {
    const token = newId()
    const groups = JSON.stringify(input.groupIds)
    const items = JSON.stringify(input.items)
    const visible = (groupId: string) => groupStaffAccess('groups.read', groupId)
    const access = await this.accessFor('content.audience', `NOT EXISTS (SELECT 1 FROM collection_preview_groups existing
        WHERE existing.collection_id = collections.id AND NOT ${visible('existing.group_id')})
      AND NOT EXISTS (SELECT 1 FROM json_each(?) incoming WHERE NOT ${visible('incoming.value')})`, 'collections.id')
    const saved = 'EXISTS (SELECT 1 FROM collections WHERE id = ? AND write_token = ?)'
    const incomingItem = (field: 'kind' | 'id') => `json_extract(incoming.value, '$.${field}')`
    const [updated, , , , , , collection, preview] = await this.db.batch([
      this.db.prepare(`UPDATE collections SET write_token = ?, revision = revision + 1
        WHERE id = ? AND revision = ? AND ${groupsExist}
          AND NOT EXISTS (SELECT 1 FROM json_each(?) incoming WHERE NOT (${previewTarget(incomingItem('kind'), incomingItem('id'), 'collections.id')}))
          AND ${access.sql}`)
        .bind(token, id, revision, groups, input.groupIds.length, items, ...access.args, groups),
      await this.audit({ action: 'collection.preview_updated', target: id, detail: auditDetailSql<'collection.preview_updated'>({
        addedGroupIds: `json((SELECT json_group_array(incoming.value) FROM json_each(?1) incoming WHERE NOT EXISTS
          (SELECT 1 FROM collection_preview_groups old WHERE old.collection_id = c.id AND old.group_id = incoming.value)))`,
        removedGroupIds: `json((SELECT json_group_array(old.group_id) FROM collection_preview_groups old WHERE old.collection_id = c.id
          AND NOT EXISTS (SELECT 1 FROM json_each(?1) incoming WHERE incoming.value = old.group_id)))`,
        addedItems: `json((SELECT json_group_array(json_object('kind', ${incomingItem('kind')}, 'id', ${incomingItem('id')})) FROM json_each(?4) incoming
          WHERE NOT EXISTS (SELECT 1 FROM collection_preview_items old WHERE old.collection_id = c.id
            AND (old.kind, old.item_id) = (${incomingItem('kind')}, ${incomingItem('id')}))))`,
        removedItems: `json((SELECT json_group_array(json_object('kind', old.kind, 'id', old.item_id)) FROM collection_preview_items old
          WHERE old.collection_id = c.id AND NOT EXISTS (SELECT 1 FROM json_each(?4) incoming
            WHERE (${incomingItem('kind')}, ${incomingItem('id')}) = (old.kind, old.item_id))))`,
      }) }, { from: 'collections c', sql: 'c.id = ?2 AND c.write_token = ?3', args: [groups, id, token, items] }),
      this.db.prepare(`DELETE FROM collection_preview_groups WHERE collection_id = ? AND ${saved}`).bind(id, id, token),
      this.db.prepare(`DELETE FROM collection_preview_items WHERE collection_id = ? AND ${saved}`).bind(id, id, token),
      this.db.prepare(`INSERT INTO collection_preview_groups (collection_id, group_id)
        SELECT c.id, j.value FROM collections c, json_each(?) j WHERE c.id = ? AND c.write_token = ?`).bind(groups, id, token),
      this.db.prepare(`INSERT INTO collection_preview_items (collection_id, kind, item_id)
        SELECT c.id, json_extract(j.value, '$.kind'), json_extract(j.value, '$.id') FROM collections c, json_each(?) j
        WHERE c.id = ? AND c.write_token = ?`).bind(items, id, token),
      this.db.prepare(managedCollections('c.id = ? AND c.write_token = ?')).bind(this.actor, await this.session, id, token),
      this.db.prepare(`${viewer} SELECT ${previewFields} FROM collections c CROSS JOIN viewer actor WHERE c.id = ? AND c.write_token = ?`)
        .bind(this.actor, await this.session, id, token),
    ])
    const savedCollection = updated!.meta.changes === 1 ? collection!.results[0] as CollectionRow | undefined : undefined
    const savedPreview = preview!.results[0] as PreviewRow | undefined
    return savedCollection && savedPreview ? { collection: managedCollection(savedCollection), preview: collectionPreview(savedPreview) } : null
  }

  /** Publishes or archives a collection at `revision`; the collection as the workspace lists it, or null. */
  async collectionStatus(id: string, revision: number, published: boolean): Promise<ManagedCollection | null> {
    const now = Date.now()
    const access = await this.accessFor('content.publish', '1', 'collections.id')
    const statement = published
      ? this.db.prepare(`UPDATE collections SET published_at = COALESCE(published_at, ?), archived_at = NULL, revision = revision + 1
          WHERE id = ? AND revision = ? AND (published_at IS NULL OR archived_at IS NOT NULL)
          AND ${publishedContentExists('collections.id')}
          AND ${access.sql}`).bind(now, id, revision, ...access.args)
      : this.db.prepare(`UPDATE collections SET archived_at = ?, revision = revision + 1
          WHERE id = ? AND revision = ? AND published_at IS NOT NULL AND archived_at IS NULL AND ${access.sql}`).bind(now, id, revision, ...access.args)
    const [updated, , collection] = await this.db.batch([
      statement,
      await this.audit({ action: published ? 'collection.published' : 'collection.archived', target: id }),
      this.db.prepare(managedCollections('c.id = ?')).bind(this.actor, await this.session, id),
    ])
    const saved = updated!.meta.changes === 1 ? collection!.results[0] as CollectionRow | undefined : undefined
    return saved ? managedCollection(saved) : null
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

  /** Saves a practice set draft whose question images were all uploaded to its collection; the draft as saved, or null. */
  async saveDraft(id: string, input: DraftInput, revision: number | null): Promise<ResourceDraft | null> {
    const access = await this.accessFor('content.edit', '1', revision === null ? 'collections.id' : 'resource_drafts.collection_id')
    const imagesUploaded = (collection: string) => `NOT EXISTS (SELECT 1 FROM json_each(?1) j
      WHERE json_extract(j.value, '$.image.id') IS NOT NULL AND NOT EXISTS (SELECT 1 FROM question_images i
        WHERE i.id = json_extract(j.value, '$.image.id') AND i.collection_id = ${collection}))`
    const statement = revision === null
      ? this.db.prepare(`INSERT INTO resource_drafts (id, collection_id, title, questions)
          SELECT ?2, id, ?, ?1 FROM collections WHERE id = ? AND ${imagesUploaded('collections.id')} AND ${access.sql}
          ON CONFLICT DO NOTHING RETURNING ${resourceFields}`)
        .bind(input.questions, id, input.title, input.collectionId, ...access.args)
      : this.db.prepare(`UPDATE resource_drafts SET questions = ?1, title = ?, revision = revision + 1
          WHERE id = ? AND collection_id = ? AND revision = ? AND ${imagesUploaded('resource_drafts.collection_id')} AND ${access.sql}
          RETURNING ${resourceFields}`)
        .bind(input.questions, input.title, id, input.collectionId, revision, ...access.args)
    const saved = await this.saved<ResourceSummary, 'resource.created' | 'resource.updated'>(statement,
      { action: revision === null ? 'resource.created' : 'resource.updated', target: id })
    return saved && { ...saved, questions: JSON.parse(input.questions) }
  }

  /** Publishes a practice set's draft at `revision` as its next release; the draft's summary, or null. */
  async publishDraft(id: string, revision: number): Promise<ResourceSummary | null> {
    const token = newId()
    const access = await this.accessFor('content.publish', '1', 'd.collection_id')
    const [published, , , , summary] = await this.db.batch([
      this.db.prepare(`INSERT INTO catalog_releases (collection_id, slug, version, title, publication_id)
        SELECT d.collection_id, d.id,
          COALESCE((SELECT MAX(r.version) FROM catalog_releases r WHERE r.slug = d.id), 0) + 1,
          d.title, ? FROM resource_drafts d WHERE d.id = ? AND d.revision = ? AND d.published_revision IS NOT d.revision AND ${access.sql}`)
        .bind(token, id, revision, ...access.args),
      await this.audit({ action: 'resource.published', target: id, detail: { revision } }),
      this.db.prepare(`INSERT INTO catalog_questions (release_id, id, position, question_type, stem, options, image_id, image_description)
        SELECT r.id, json_extract(j.value, '$.id'), j.key, json_extract(j.value, '$.type'),
          json_extract(j.value, '$.stem'), json_extract(j.value, '$.options'),
          json_extract(j.value, '$.image.id'), json_extract(j.value, '$.image.description')
        FROM catalog_releases r JOIN resource_drafts d ON d.id = r.slug, json_each(d.questions) j WHERE r.publication_id = ?`).bind(token),
      this.db.prepare(`INSERT INTO catalog_answer_keys (release_id, question_id, answer, analysis)
        SELECT r.id, json_extract(j.value, '$.id'), json_extract(j.value, '$.answer'), json_extract(j.value, '$.analysis')
        FROM catalog_releases r JOIN resource_drafts d ON d.id = r.slug, json_each(d.questions) j WHERE r.publication_id = ?`).bind(token),
      this.db.prepare(`UPDATE resource_drafts SET published_revision = revision WHERE id = ? AND EXISTS
        (SELECT 1 FROM catalog_releases WHERE publication_id = ?) RETURNING ${resourceFields}`).bind(id, token),
    ])
    return published!.meta.changes === 1 ? summary!.results[0] as ResourceSummary : null
  }

  async canAccessContent(id: string, operation: CollectionOperation, kind: 'collection' | 'resource' | 'material' | 'exam' = 'collection') {
    const tables = { collection: 'collections', resource: 'resource_drafts', material: 'study_materials', exam: 'collection_exams' }
    const access = await this.accessFor(operation, '1', kind === 'collection' ? 'item.id' : 'item.collection_id')
    return !!await this.db.prepare(`SELECT 1 FROM ${tables[kind]} item WHERE item.id = ? AND ${access.sql}`).bind(id, ...access.args).first()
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
    return row && materialDraft(row)
  }

  /**
   * Creates a material or saves its draft at `revision`. Its original document comes only from an upload: a save keeps the
   * document the draft has when `keepDocument` is set and removes it otherwise, and a new material starts without one.
   */
  async saveMaterial(id: string, collectionId: string, input: Omit<StudyMaterialInput, 'document'>, keepDocument: boolean,
    revision: number | null): Promise<StudyMaterialDraft | null> {
    const draft = JSON.stringify({ ...input, document: null })
    const access = await this.accessFor('content.edit', banksReadable('?'), revision === null ? 'collections.id' : 'study_materials.collection_id')
    const statement = revision === null
      ? this.db.prepare(`INSERT INTO study_materials (id, collection_id, draft)
          SELECT ?, id, ? FROM collections WHERE id = ? AND ${access.sql} ON CONFLICT DO NOTHING RETURNING ${materialFields}, draft`)
        .bind(id, draft, collectionId, ...access.args, draft)
      : this.db.prepare(`UPDATE study_materials
          SET draft = json_set(?, '$.document', json(CASE WHEN ? THEN json_extract(draft, '$.document') END)),
            revision = revision + 1
          WHERE id = ? AND collection_id = ? AND revision = ? AND ${access.sql} RETURNING ${materialFields}, draft`)
        .bind(draft, Number(keepDocument), id, collectionId, revision, ...access.args, draft)
    const saved = await this.saved<StudyMaterialSummary & { draft: string }, 'material.created' | 'material.updated'>(statement,
      { action: revision === null ? 'material.created' : 'material.updated', target: id })
    return saved && materialDraft(saved)
  }

  /** Attaches an uploaded original document to a material's draft at `revision`; the draft's summary at its new revision. */
  async attachMaterialDocument(id: string, revision: number, document: MaterialDocument) {
    const access = await this.accessFor('content.edit', '1', 'study_materials.collection_id')
    const [updated] = await this.db.batch<StudyMaterialSummary>([
      this.db.prepare(`UPDATE study_materials SET draft = json_set(draft, '$.document', json(?)), revision = revision + 1
        WHERE id = ? AND revision = ? AND ${access.sql} RETURNING ${materialFields}`).bind(JSON.stringify(document), id, revision, ...access.args),
      await this.audit({ action: 'material.document_attached', target: id }),
    ])
    return updated!.results[0] ?? null
  }

  /** Publishes a material's draft at `revision`, or withdraws its publication; the material's summary, or null. */
  async publishMaterial(id: string, revision: number, withdraw: boolean): Promise<StudyMaterialSummary | null> {
    const access = await this.accessFor('content.publish', withdraw ? '1' : banksReadable('study_materials.draft'), 'study_materials.collection_id')
    const token = newId()
    // The passages come from the draft read here; the guarded update below publishes it only at `revision`.
    const material = withdraw ? null : await this.material(id)
    if (!withdraw && !material) return null
    const update = withdraw
      ? this.db.prepare(`UPDATE study_materials SET publication = NULL, published_revision = NULL, write_token = ?
          WHERE id = ? AND revision = ? AND published_revision IS NOT NULL AND ${access.sql} RETURNING ${materialFields}`)
      : this.db.prepare(`UPDATE study_materials SET publication = draft, published_revision = revision, write_token = ?
          WHERE id = ? AND revision = ? AND published_revision IS NOT revision AND ${access.sql} RETURNING ${materialFields}`)
    const passages = material ? materialPassages(material) : []
    if (material && !passages.length) return null
    const [updated] = await this.db.batch<StudyMaterialSummary>([
      update.bind(token, id, revision, ...access.args),
      await this.audit({ action: withdraw ? 'material.withdrawn' : 'material.published', target: id, detail: { revision } }),
      ...replaceMaterialPassages(this.db, id, material ? revision : null, passages,
        'EXISTS (SELECT 1 FROM study_materials WHERE id = ? AND write_token = ?)', [id, token]),
    ])
    return updated!.results[0] ?? null
  }

  /** A collection's exams, and the released practice sets of the collection they can draw from. */
  async exams(collectionId: string): Promise<{ exams: ExamSummary[]; sets: ExamSetChoice[] }> {
    const access = await this.accessFor('content.read', '1', 'collection_exams.collection_id')
    const setsAccess = await this.accessFor('content.read', '1', 'r.collection_id')
    const [exams, sets] = await this.db.batch<ExamRow | ExamSetChoice>([
      this.db.prepare(`SELECT ${examFields} FROM collection_exams WHERE collection_exams.collection_id = ? AND ${access.sql}
        ORDER BY json_extract(collection_exams.draft, '$.title') COLLATE NOCASE, id`).bind(collectionId, ...access.args),
      this.db.prepare(`SELECT r.slug, r.title, (SELECT COUNT(*) FROM catalog_questions q WHERE q.release_id = r.id) AS questionCount
        FROM catalog_releases r WHERE r.collection_id = ? AND ${latestRelease('r')} AND ${setsAccess.sql}
        ORDER BY r.title COLLATE NOCASE, r.slug`).bind(collectionId, ...setsAccess.args),
    ])
    return {
      exams: (exams.results as ExamRow[]).map(({ draft, ...row }) => {
        const { title, minutes, passPercent } = JSON.parse(draft) as ExamInput
        return { ...row, title, minutes, passPercent }
      }),
      sets: sets.results as ExamSetChoice[],
    }
  }

  async exam(id: string): Promise<ExamDraft | null> {
    const access = await this.accessFor('content.read', '1', 'collection_exams.collection_id')
    const row = await this.db.prepare(`SELECT ${examFields} FROM collection_exams WHERE collection_exams.id = ? AND ${access.sql}`)
      .bind(id, ...access.args).first<ExamRow>()
    if (!row) return null
    const { questionCount: _count, ...exam } = examDraft(row)
    return exam
  }

  /**
   * Creates an exam or saves its draft at `revision`, when every section draws from a released practice set of its
   * collection; the exam as saved, or null.
   */
  async saveExam(id: string, collectionId: string, input: ExamInput, revision: number | null): Promise<SavedExam | null> {
    const draft = JSON.stringify(input)
    const access = await this.accessFor('content.edit', '1', revision === null ? 'collections.id' : 'collection_exams.collection_id')
    const statement = revision === null
      ? this.db.prepare(`INSERT INTO collection_exams (id, collection_id, draft)
          SELECT ?1, id, ?2 FROM collections WHERE id = ?3 AND ${sectionsReleased('?2', 'collections.id')} AND ${access.sql}
          ON CONFLICT DO NOTHING RETURNING ${examFields}`)
      : this.db.prepare(`UPDATE collection_exams SET draft = ?2, revision = revision + 1
          WHERE id = ?1 AND collection_id = ?3 AND revision = ?4 AND ${sectionsReleased('?2', 'collection_exams.collection_id')}
            AND ${access.sql} RETURNING ${examFields}`)
    const args = revision === null ? [id, draft, collectionId] : [id, draft, collectionId, revision]
    const saved = await this.saved<ExamRow, 'exam.created' | 'exam.updated'>(statement.bind(...args, ...access.args),
      { action: revision === null ? 'exam.created' : 'exam.updated', target: id })
    return saved && examDraft(saved)
  }

  /**
   * Publishes an exam's draft at `revision` for learners to take, or withdraws it; attempts under way keep their terms.
   * The exam's summary, or null.
   */
  async publishExam(id: string, revision: number, withdraw: boolean): Promise<ExamSummary | null> {
    const access = await this.accessFor('content.publish', '1', 'collection_exams.collection_id')
    const statement = withdraw
      ? this.db.prepare(`UPDATE collection_exams SET publication = NULL, published_revision = NULL
          WHERE id = ?1 AND revision = ?2 AND published_revision IS NOT NULL AND ${access.sql} RETURNING ${examFields}`)
      : this.db.prepare(`UPDATE collection_exams SET publication = draft, published_revision = revision
          WHERE id = ?1 AND revision = ?2 AND published_revision IS NOT revision
            AND ${sectionsReleased('collection_exams.draft', 'collection_exams.collection_id')} AND ${access.sql} RETURNING ${examFields}`)
    const saved = await this.saved<ExamRow, 'exam.withdrawn' | 'exam.published'>(statement.bind(id, revision, ...access.args),
      { action: withdraw ? 'exam.withdrawn' : 'exam.published', target: id, detail: { revision } })
    if (!saved) return null
    const { sections: _sections, ...summary } = examDraft(saved)
    return summary
  }
}
