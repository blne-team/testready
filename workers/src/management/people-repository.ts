import { learnerPermissions, managerPermissions, newId, pageLimits, type AccountAccessChange, type AccountLink, type AccountPermission, type AccountRole, type AccountStatus, type AuditAction, type AuditEvent, type AuditLogPage, type CollectionDelegation, type GroupDelegation, type GroupPolicyChange, type Invitation, type InvitationInput, type LearnerPermission, type ManagedAccount, type ManagedGroupMember, type RecoveryRequest } from '@testready/shared'
import { collectionDelegations, grantColumns, groupDelegations, managerGrants } from '../platform/staff-grants'
import { auditDetailSql, auditSql, type AuditChange } from '../platform/audit'
import { issueLinkStatement, newLinkToken } from '../sign-in/account-links'
import { pageOf } from '../platform/http'
import { collectionStaffAccess, groupStaffAccess, ownerRole, siteStaffAccess } from '../platform/access-sql'
import { groupsExist, StaffRepository, viewer } from './staff-repository'
import { accountAllowance, accountAllowanceOf } from '../ai/learner-model'
import { claimWindowStart } from '../platform/stored-objects'
import { accountQuotasOf, accountQuotasView } from './quotas'

type AccountRow = Omit<ManagedAccount, 'groupIds' | 'permissions' | 'groupDelegations' | 'collectionDelegations' | 'aiAllowance' | 'quotas'> & {
  groupIds: string | null; permissions: string | null; aiAllowance: string | null; quotas: string | null; globalGrants: string | null; scopedGrants: string | null
  collectionGrants: string | null
}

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
    WHEN 'practice_set' THEN ${named('item.title', 'practice_set_drafts item', 'item.collection_id')}
    WHEN 'material' THEN ${named("json_extract(item.draft, '$.title')", 'materials item', 'item.collection_id')}
    WHEN 'exam' THEN ${named("json_extract(item.draft, '$.title')", 'collection_exams item', 'item.collection_id')}
    WHEN 'learning' THEN ${learning} WHEN 'guide' THEN ${learning}
    WHEN 'module' THEN ${inLearning('learning_modules')} WHEN 'lecture' THEN ${inLearning('learning_lectures')} END`
}
/** The audit actions that remove an account, whose detail records its name and email. */
const removedAccountActions = "('account.deleted', 'account.invitation_revoked')"
const manageableAccount = `target.id <> actor.id AND (target.role = 'learner' OR (${ownerRole} AND target.role = 'manager'))`
/** Accounts staff can enroll in groups: invited and active ones, not suspended. */
const enrollableAccount = (account: string) => `${account}.status IN ('invited', 'active')`

/** People in the manager workspace: accounts and their links, status, roles, permissions and delegations, learner groups and the audit log. */
export class PeopleRepository extends StaffRepository {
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
        CASE WHEN ${ownerRole} THEN ${grantColumns.collections('u.id')} END AS collectionGrants,
        CASE WHEN ${siteStaffAccess('ai.config.read')} THEN ${accountAllowance('u.id')} END AS aiAllowance,
        CASE WHEN ${ownerRole} THEN ${accountQuotasView('u.id', '?')} END AS quotas
      FROM users u CROSS JOIN viewer actor
      WHERE ${siteStaffAccess('accounts.read')} AND ${where}
      ORDER BY u.id LIMIT ?
    `).bind(this.actor, await this.session, Date.now(), claimWindowStart(), ...args, limit).all<AccountRow>()
    return results.map(({ permissions, globalGrants, scopedGrants, collectionGrants, aiAllowance, quotas, ...row }): ManagedAccount => {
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
        aiAllowance: aiAllowance === null ? null : accountAllowanceOf(aiAllowance),
        quotas: quotas === null ? null : accountQuotasOf(quotas),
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
    const access = await this.accessFor('accounts.invite', enrollable)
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
    const access = await this.accessFor('accounts.invite', `${manageableAccount} AND target.status = 'invited'`)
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
    const access = await this.accessFor('accounts.recovery.write', `${manageableAccount} AND target.status = 'active'`)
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
    const access = await this.accessFor('accounts.invite', `${manageableAccount} AND target.status = 'invited'`)
    const [, deleted] = await this.db.batch([
      await this.audit({ action: 'account.invitation_revoked', target: auditSql('target.id'),
        detail: auditDetailSql<'account.invitation_revoked'>({ name: 'target.name', email: 'target.email' }) },
      { from: 'users target', sql: `target.id = ? AND ${access.sql}`, args: [id, ...access.args] }),
      this.db.prepare("DELETE FROM users WHERE id = ? AND status = 'invited' AND changes() = 1").bind(id),
    ])
    return deleted!.meta.changes > 0
  }

  /** A page of the audit entries the actor may read, newest first: those before entry `before`, or the latest when null. */
  async auditLog(before: number | null): Promise<AuditLogPage> {
    const access = await this.accessFor('audit.view', `a.action != 'tutor.report_read' OR ${ownerRole}`)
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
      WHERE ${access.sql} AND (? IS NULL OR a.id < ?) ORDER BY a.id DESC LIMIT ?
    `).bind(this.actor, await this.session, ...access.args, before, before, pageLimits.auditEvents + 1)
      .all<Omit<AuditEvent, 'detail'> & { detail: string | null }>()
    const { page, last } = pageOf(results, pageLimits.auditEvents)
    return {
      events: page.map(({ detail, ...event }) => ({ ...event, detail: detail === null ? null : JSON.parse(detail) }) as AuditEvent),
      nextCursor: last ? String(last.id) : null,
    }
  }

  /** Runs `statement` and, when it changed rows, the audit entry for `change`; whether it changed rows. */
  private async write<A extends AuditAction>(statement: D1PreparedStatement, change: AuditChange<A>) {
    const [updated] = await this.db.batch([statement, await this.audit(change)])
    return updated.meta.changes > 0
  }

  async createGroup(id: string, name: string) {
    const access = await this.accessFor('groups.create')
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
    const scope = await this.accessFor({ permission: 'groups.write', groupId })
    return this.write(this.db.prepare(`UPDATE learner_groups SET name = ?
      WHERE id = ? AND name = ? AND name <> ? AND ${scope.sql}
        AND NOT EXISTS (SELECT 1 FROM learner_groups WHERE name = ? COLLATE NOCASE AND id <> ?)`)
      .bind(name, groupId, expectedName, name, ...scope.args, name, groupId), { action: 'group.renamed', target: groupId, detail: { name } })
  }

  async deleteGroup(groupId: string) {
    const scope = await this.accessFor({ permission: 'groups.write', groupId })
    // Authorize and capture the current name before the delete cascades to the actor's group delegation.
    const [, deleted] = await this.db.batch([
      await this.audit({ action: 'group.deleted', target: auditSql('g.id'), detail: auditDetailSql<'group.deleted'>({ name: 'g.name' }) },
        { from: 'learner_groups g', sql: `g.id = ? AND ${scope.sql}`, args: [groupId, ...scope.args] }),
      this.db.prepare('DELETE FROM learner_groups WHERE id = ? AND changes() = 1 RETURNING id').bind(groupId),
    ])
    return deleted.results.length === 1
  }

  async members(groupId: string, after: string) {
    const access = await this.accessFor({ permission: 'groups.members.read', groupId })
    const { results } = await this.db.prepare(`
      SELECT u.id, u.name, u.email, u.role FROM group_members m JOIN users u ON u.id = m.user_id
      WHERE m.group_id = ? AND u.id > ? AND ${access.sql}
      ORDER BY u.id LIMIT ?
    `).bind(groupId, after, ...access.args, pageLimits.groupMembers + 1).all<ManagedGroupMember>()
    const { page, last } = pageOf(results, pageLimits.groupMembers)
    return { members: page, nextCursor: last?.id ?? null }
  }

  /** Removes account `userId` from group `groupId`; whether it was a member the actor may remove. */
  async removeMember(groupId: string, userId: string) {
    const scope = await this.accessFor({ permission: 'groups.members.write', groupId },
      `EXISTS (SELECT 1 FROM users target WHERE target.id = ? AND ${manageableAccount})`)
    return this.write(this.db.prepare(`DELETE FROM group_members WHERE group_id = ? AND user_id = ? AND ${scope.sql}`)
      .bind(groupId, userId, ...scope.args, userId), { action: 'group.member_removed', target: userId, detail: { groupId } })
  }

  /**
   * Adds the one account whose id or email is `emailOrId` to group `groupId`, the one way staff add a member; `member`
   * when it already belongs to the group, `false` when none matches.
   */
  async enrollMember(groupId: string, emailOrId: string): Promise<'added' | 'member' | false> {
    const scope = await this.accessFor({ permission: 'groups.members.write', groupId }, manageableAccount)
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

  async canControlAccount(id: string, permission: 'accounts.status.write' | 'accounts.sessions.revoke') {
    const access = await this.accessFor(permission, manageableAccount)
    return !!await this.db.prepare(`SELECT 1 FROM users target WHERE target.id = ? AND ${access.sql}`)
      .bind(id, ...access.args).first()
  }

  async accountStatus(id: string, suspended: boolean) {
    const [from, to] = suspended ? ['active', 'suspended'] : ['suspended', 'active']
    const access = await this.accessFor('accounts.status.write', manageableAccount)
    const [updated] = await this.db.batch([
      this.db.prepare(`UPDATE users AS target SET status = ? WHERE id = ? AND status = ? AND ${access.sql}`).bind(to, id, from, ...access.args),
      await this.audit({ action: suspended ? 'account.suspended' : 'account.reactivated', target: id }),
      // Suspending ends the account's sessions, browser and agent alike.
      ...suspended ? [this.db.prepare(`DELETE FROM sessions WHERE user_id = ?1
        AND EXISTS (SELECT 1 FROM users WHERE id = ?1 AND status = 'suspended')`).bind(id)] : [],
    ])
    return updated.meta.changes === 1
  }

  async revokeSessions(id: string) {
    const access = await this.accessFor('accounts.sessions.revoke',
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
}
