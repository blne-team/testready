import {
  canLearn, canManageContent, canOpenManagement, hasGroupPermission, hasPermission, learningOperations, requiredGrants,
  type CollectionManagementPermission, type GroupManagementPermission, type HostedAccount, type LearningOperation, type ManagerPermission,
} from '@testready/shared'

export const collectionOperations = {
  'content.read': 'content.read',
  'content.edit': 'content.write',
  'content.publish': 'content.publish',
  'content.audience': 'content.audience.write',
} as const satisfies Record<string, CollectionManagementPermission>

export const staffOperations = {
  'directory.read': 'accounts.read',
  'account.status': 'accounts.status.write',
  'account.revoke': 'accounts.sessions.revoke',
  'account.invite': 'accounts.invite',
  'account.recover': 'accounts.recovery.write',
  'group.create': 'groups.create',
  ...collectionOperations,
  'audit.read': 'audit.view',
  'ai.config': 'ai.config.read',
  'ai.configure': 'ai.config.write',
} as const satisfies Record<string, ManagerPermission>

export const groupOperations = {
  'group.write': 'groups.write',
  'group.roster': 'groups.members.read',
  'group.enroll': 'groups.members.write',
} as const satisfies Record<string, GroupManagementPermission>

export type StaffOperation = keyof typeof staffOperations
export type CollectionOperation = keyof typeof collectionOperations
export type GroupOperation = keyof typeof groupOperations
/**
 * `learning.author` admits anyone who may author some learning: staff who read a collection's content, or a learner who
 * creates learnings of their own. Repositories decide which learnings, in SQL.
 */
export type Operation = 'public' | 'session' | 'owner' | 'workspace' | 'learning.author' | LearningOperation | StaffOperation | GroupOperation

export function hasOperation<T extends Record<string, unknown>>(operations: T, operation: Operation): operation is keyof T & Operation {
  return Object.hasOwn(operations, operation)
}

export function allows(actor: HostedAccount, operation: Operation, groupId?: string): boolean {
  if (operation === 'session') return true
  if (operation === 'owner') return actor.role === 'owner'
  if (operation === 'learning.author') return canLearn(actor, 'learning.create') || canManageContent(actor, 'content.read')
  if (hasOperation(learningOperations, operation)) return canLearn(actor, operation)
  if (actor.role === 'learner') return false
  if (operation === 'workspace') return canOpenManagement(actor)
  if (hasOperation(collectionOperations, operation)) return canManageContent(actor, collectionOperations[operation])
  if (hasOperation(staffOperations, operation)) {
    return requiredGrants(staffOperations[operation]).every(permission => hasPermission(actor, permission))
  }
  return !!groupId && hasOperation(groupOperations, operation) &&
    hasGroupPermission(actor, groupId, groupOperations[operation])
}
