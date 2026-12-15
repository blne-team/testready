/** Roles, permissions, the operations they allow and the capability predicates both apps check them with. */

export type AccountRole = 'learner' | 'manager' | 'owner'

export const groupManagementPermissions = ['groups.read', 'groups.members.read', 'groups.policy.read', 'groups.write', 'groups.members.write'] as const
export type GroupManagementPermission = typeof groupManagementPermissions[number]
export const collectionManagementPermissions = ['content.read', 'content.write', 'content.publish', 'content.audience.write', 'content.tutor.preview'] as const
export type CollectionManagementPermission = typeof collectionManagementPermissions[number]
export const managerPermissions = [
  'accounts.read', 'accounts.grants.read', 'accounts.status.write', 'accounts.sessions.revoke', 'accounts.invite', 'accounts.recovery.write',
  'groups.create', ...groupManagementPermissions,
  ...collectionManagementPermissions, 'audit.view', 'ai.config.read', 'ai.config.write',
] as const
export type ManagerPermission = typeof managerPermissions[number]
export interface GroupDelegation {
  groupId: string
  permissions: GroupManagementPermission[]
}
export interface CollectionDelegation {
  collectionId: string
  permissions: CollectionManagementPermission[]
}
export const learnerPermissions = [
  'practice.view', 'practice.submit', 'practice.answers', 'practice.explain', 'generate.run', 'search.view', 'search.explain',
  'learning.view', 'learning.explain', 'learning.boards', 'learning.create', 'speech.use', 'images.generate',
] as const
export type LearnerPermission = typeof learnerPermissions[number]
export const learningOperations = {
  'learning.read': ['learning.view'],
  /** Create boards and add materials of one's own inside a learning. */
  'learning.boards': ['learning.view', 'learning.boards'],
  /** Create and edit learnings of one's own from a collection one can read. */
  'learning.create': ['learning.view', 'learning.create'],
  'ai.learning_explain': ['learning.view', 'learning.explain'],
  'practice.read': ['practice.view'],
  'practice.write': ['practice.view', 'practice.submit'],
  /**
   * See the answer key: a checked answer's reference answer, explanation, feedback per response and the tutor's feedback,
   * in practice, exams, reviews and Mistake boards. Without it, an answer is only right or wrong.
   */
  'practice.answers': ['practice.view', 'practice.answers'],
  /** The Practice Tutor reads the answer key, so it needs `practice.answers` too. */
  'ai.practice_explain': ['practice.view', 'practice.answers', 'practice.explain'],
  'catalog.search': ['search.view'],
  'ai.explain': ['search.view', 'search.explain'],
  'ai.generate': ['generate.run'],
  'ai.speech': ['speech.use'],
  'ai.image': ['images.generate'],
} as const satisfies Record<string, readonly LearnerPermission[]>
export type LearningOperation = keyof typeof learningOperations
export const accountPermissions = [...managerPermissions, ...learnerPermissions] as const
export type AccountPermission = typeof accountPermissions[number]

/** The manager permissions each manager permission needs beside it. */
const managerPrerequisites: Partial<Record<ManagerPermission, readonly ManagerPermission[]>> = {
  'accounts.grants.read': ['accounts.read'],
  'accounts.status.write': ['accounts.read'],
  'accounts.sessions.revoke': ['accounts.read'],
  'accounts.invite': ['accounts.read'],
  'accounts.recovery.write': ['accounts.read'],
  'groups.create': ['groups.read'],
  'groups.members.read': ['groups.read'],
  'groups.policy.read': ['groups.read'],
  'groups.write': ['groups.read'],
  'groups.members.write': ['groups.read'],
  'content.write': ['content.read'],
  'content.audience.write': ['content.read', 'content.write'],
  'content.publish': ['content.read'],
  'content.tutor.preview': ['content.read', 'content.write'],
  'ai.config.write': ['ai.config.read'],
}

/**
 * What each permission needs beside it to take effect, for manager and learner permissions alike. A manager permission
 * needs its prerequisites in the same grant: one that lacks them is refused (`missingPrerequisites`). A learner permission
 * needs the other grants of the operation it is the last of (`learningOperations`, such as `practice.view` for `practice.submit`), which an
 * account may also hold through its learner groups, so a grant that lacks them is allowed and the editors say what it needs.
 */
export const permissionPrerequisites: Partial<Record<AccountPermission, readonly AccountPermission[]>> = {
  ...Object.fromEntries(Object.values(learningOperations).flatMap(operation => operation.length > 1
    ? [[operation.at(-1)!, operation.slice(0, -1)]] : [])),
  ...managerPrerequisites,
}

/** Whether `value` names an account permission, such as one an audit entry records. */
export function isAccountPermission(value: string): value is AccountPermission {
  return accountPermissions.some(permission => permission === value)
}

/** Whether manager permission `permission` may be delegated for one learner group. */
export function isGroupManagementPermission(permission: string): permission is GroupManagementPermission {
  return groupManagementPermissions.some(granted => granted === permission)
}

/** Whether manager permission `permission` may be delegated for one collection. */
export function isCollectionManagementPermission(permission: string): permission is CollectionManagementPermission {
  return collectionManagementPermissions.some(granted => granted === permission)
}

/** Whether `permission` is a manager permission, whose prerequisites must be granted with it. */
export function isManagerPermission(permission: string): permission is ManagerPermission {
  return managerPermissions.some(granted => granted === permission)
}

/** Everything an account must hold to use manager permission `permission`: the permission and its prerequisites. */
export function requiredGrants(permission: ManagerPermission): ManagerPermission[] {
  return [permission, ...(managerPrerequisites[permission] ?? [])]
}

/** The prerequisites the manager permissions in `grants` need that `grants` lacks; empty when the list may be granted as it is. */
export function missingPrerequisites(grants: readonly string[]): ManagerPermission[] {
  return [...new Set(grants.filter(isManagerPermission).flatMap(grant => (managerPrerequisites[grant] ?? []).filter(required => !grants.includes(required))))]
}

/** What an account may do: its permissions, and the groups and collections delegated to it. */
export interface AccountGrants {
  permissions: AccountPermission[]
  groupDelegations?: GroupDelegation[]
  collectionDelegations?: CollectionDelegation[]
}

export function hasPermission(account: AccountGrants, permission: AccountPermission) {
  return account.permissions.includes(permission)
}

export function canLearn(account: AccountGrants, operation: LearningOperation) {
  return learningOperations[operation].every(permission => hasPermission(account, permission))
}

export function hasGroupPermission(account: AccountGrants, groupId: string, permission: GroupManagementPermission) {
  const access = account.groupDelegations?.find(grant => grant.groupId === groupId)?.permissions ?? []
  return (hasPermission(account, 'groups.read') && hasPermission(account, permission)) ||
    (access.includes('groups.read') && access.includes(permission))
}

export function canBrowseGroups(account: AccountGrants) {
  return hasPermission(account, 'groups.read') || Boolean(account.groupDelegations?.some(grant => grant.permissions.includes('groups.read')))
}

export function canManageContent(account: AccountGrants, permission: CollectionManagementPermission, collectionId?: string) {
  if (canManage(account, permission)) return true
  const required = requiredGrants(permission)
  return account.collectionDelegations?.some(assignment => (collectionId === undefined || assignment.collectionId === collectionId) &&
    required.every(grant => assignment.permissions.some(permission => permission === grant))) ?? false
}

/**
 * Whether staff account `actor` may manage account `target` (its status, sessions, groups, grants and links): never its
 * own, a learner's, and a manager's only as the owner. The Worker holds the same rule in SQL (`manageableAccount`).
 */
export function mayManageAccount(actor: { id: string; role: AccountRole }, target: { id: string; role: AccountRole }) {
  return actor.id !== target.id && (target.role === 'learner' || (actor.role === 'owner' && target.role === 'manager'))
}

export function canOpenManagement(account: AccountGrants) {
  return hasPermission(account, 'accounts.read') || canManageContent(account, 'content.read') ||
    hasPermission(account, 'audit.view') || canBrowseGroups(account)
}

/**
 * Whether the account holds manager permission `permission` account-wide, with its prerequisites. Manager permissions are
 * held only by managers and, by role, owners, so the grants alone decide. A collection or group permission may also be
 * delegated for one collection or group: `canManageContent` and `hasGroupPermission` count those delegations.
 */
export function canManage(account: AccountGrants, permission: ManagerPermission) {
  return requiredGrants(permission).every(grant => hasPermission(account, grant))
}
