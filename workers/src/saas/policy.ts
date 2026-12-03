import {
  canLearn, canManageContent, canOpenLearning, canOpenManagement, hasGroupPermission, hasPermission, learningOperations, managerPermissionPrerequisites,
  type CollectionManagementPermission, type GroupManagementPermission, type HostedAccount, type LearningOperation, type ManagerPermission,
} from '../../../packages/shared/src/saas'

export const collectionOperations = {
  'content.read': 'content.read',
  'content.edit': 'content.write',
  'content.audience': 'content.audience.write',
  'content.publish': 'content.publish',
  'content.preview': 'content.tutor.preview',
} as const satisfies Record<string, CollectionManagementPermission>

export const staffOperations = {
  'directory.read': 'accounts.read',
  'account.status': 'accounts.status.write',
  'account.revoke': 'accounts.sessions.revoke',
  'group.create': 'groups.create',
  ...collectionOperations,
  'audit.read': 'audit.view',
  'ai.config': 'ai.config.read',
  'ai.configure': 'ai.config.write',
} as const satisfies Record<string, ManagerPermission>

export const groupOperations = {
  'group.rename': 'groups.write',
  'group.roster': 'groups.members.read',
  'group.enroll': 'groups.members.write',
} as const satisfies Record<string, GroupManagementPermission>

export type StaffOperation = keyof typeof staffOperations
export type CollectionOperation = keyof typeof collectionOperations
export type GroupOperation = keyof typeof groupOperations
export type Operation = 'public' | 'session' | 'owner' | 'workspace' | 'learning.home' | LearningOperation | StaffOperation | GroupOperation
export function hasOperation<T extends Record<string, unknown>>(operations: T, operation: Operation): operation is keyof T & Operation {
  return Object.hasOwn(operations, operation)
}

export function staffGrants(permission: ManagerPermission) {
  return [permission, ...(managerPermissionPrerequisites[permission] ?? [])]
}

export function allows(actor: HostedAccount, operation: Operation, groupId?: string): boolean {
  if (operation === 'session') return true
  if (operation === 'owner') return actor.role === 'owner'
  if (operation === 'learning.home') return canOpenLearning(actor)
  if (hasOperation(learningOperations, operation)) return canLearn(actor, operation)
  if (actor.role === 'learner') return false
  if (operation === 'workspace') return canOpenManagement(actor)
  if (hasOperation(collectionOperations, operation)) return canManageContent(actor, collectionOperations[operation])
  if (hasOperation(staffOperations, operation)) {
    return staffGrants(staffOperations[operation]).every(permission => hasPermission(actor, permission))
  }
  return !!groupId && hasOperation(groupOperations, operation) &&
    hasGroupPermission(actor, groupId, groupOperations[operation])
}
