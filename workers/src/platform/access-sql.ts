import { learningOperations, type CollectionManagementPermission, type GroupManagementPermission, type LearningOperation, type ManagerPermission } from '../../../packages/shared/src/saas'
import { staffGrants } from './policy'

export const activeAccount = (account: string) => `${account}.disabled_at IS NULL`
export const activeSession = (session: string) =>
  `${session}.expires_at > CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)`

export function learningGrantRows(account: string) {
  return `SELECT permission FROM account_permissions WHERE user_id = ${account}
    UNION ALL
    SELECT p.value AS permission FROM group_members m JOIN learner_groups g ON g.id = m.group_id, json_each(g.permissions) p
    WHERE m.user_id = ${account}`
}

export function liveAccount(account: string, condition = '1', token = '?') {
  return `EXISTS (SELECT 1 FROM users actor JOIN sessions session ON session.user_id = actor.id
    WHERE actor.id = ${account} AND session.token_digest = ${token}
      AND ${activeAccount('actor')} AND ${activeSession('session')} AND ${condition})`
}

export function learningAccess(operation: LearningOperation) {
  const permissions = learningOperations[operation]
  return `(actor.role = 'owner' OR (SELECT COUNT(DISTINCT permission) FROM (${learningGrantRows('actor.id')})
    WHERE permission IN (${permissions.map(permission => `'${permission}'`).join(', ')})) = ${permissions.length})`
}

function staffAccess(grants: string) {
  return `(actor.role = 'owner' OR (actor.role = 'manager' AND ${grants}))`
}

export function siteStaffAccess(permission: ManagerPermission) {
  return staffAccess(staffGrants(permission).map(grant =>
    `EXISTS (SELECT 1 FROM management_grants WHERE user_id = actor.id AND group_id IS NULL AND permission = '${grant}')`,
  ).join(' AND '))
}

export function collectionStaffAccess(permission: CollectionManagementPermission, collectionId: string) {
  const assigned = staffGrants(permission).map(grant =>
    `EXISTS (SELECT 1 FROM collection_management_grants scoped WHERE scoped.user_id = actor.id
      AND scoped.collection_id = ${collectionId} AND scoped.permission = '${grant}')`).join(' AND ')
  return `(${siteStaffAccess(permission)} OR (actor.role = 'manager' AND ${assigned}))`
}

export function groupStaffAccess(permission: GroupManagementPermission, groupId: string) {
  return staffAccess(`EXISTS (SELECT 1 FROM management_grants action WHERE action.user_id = actor.id
    AND action.permission = '${permission}' AND (action.group_id IS NULL OR action.group_id = ${groupId})
    AND EXISTS (SELECT 1 FROM management_grants reader WHERE reader.user_id = actor.id
      AND reader.permission = 'groups.read' AND reader.group_id IS action.group_id))`)
}

// The account expression is supplied by repository code, either a bind or an owned row.
export function collectionAccess(account = '?', collection = 'c') {
  return `${collection}.published_at IS NOT NULL AND (${collection}.audience = 'signed_in' OR EXISTS (
    SELECT 1 FROM collection_groups cg JOIN group_members gm ON gm.group_id = cg.group_id
    WHERE cg.collection_id = ${collection}.id AND gm.user_id = ${account}
  ))`
}
