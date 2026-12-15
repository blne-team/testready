import {
  canLearn, canManage, canManageContent, canOpenManagement, hasGroupPermission, isCollectionManagementPermission, isGroupManagementPermission,
  learningOperations, type HostedAccount, type LearningOperation, type ManagerPermission,
} from '@testready/shared'

/**
 * What a route requires of the account it acts for. Staff routes name the manager permission they need, held with its
 * prerequisites (`requiredGrants`): account-wide, or delegated for one collection (a collection permission) or for the
 * route's learner group `:id` (a group permission). Learner routes name an operation, a bundle of learner permissions
 * (`learningOperations`). `learning.author` admits anyone who may author some learning: staff who read a collection's
 * content, or a learner who creates learnings of their own; repositories decide which learnings, in SQL.
 */
export type Operation = 'public' | 'session' | 'owner' | 'workspace' | 'learning.author' | LearningOperation | ManagerPermission

const isLearningOperation = (operation: Operation): operation is LearningOperation => Object.hasOwn(learningOperations, operation)

export function allows(actor: HostedAccount, operation: Operation, groupId?: string): boolean {
  if (operation === 'public' || operation === 'session') return true
  if (operation === 'owner') return actor.role === 'owner'
  if (operation === 'learning.author') return canLearn(actor, 'learning.create') || canManageContent(actor, 'content.read')
  if (isLearningOperation(operation)) return canLearn(actor, operation)
  if (actor.role === 'learner') return false
  if (operation === 'workspace') return canOpenManagement(actor)
  if (isCollectionManagementPermission(operation)) return canManageContent(actor, operation)
  if (isGroupManagementPermission(operation)) return !!groupId && hasGroupPermission(actor, groupId, operation)
  return canManage(actor, operation)
}

/** Whether `operation` is a group permission, which a route checks for its learner group `:id`. */
export const groupScoped = (operation: Operation) => isGroupManagementPermission(operation)
