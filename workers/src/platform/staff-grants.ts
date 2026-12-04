import {
  collectionManagementPermissions, groupManagementPermissions, managerPermissions,
  type CollectionDelegation, type CollectionManagementPermission, type GroupDelegation, type GroupManagementPermission, type ManagerPermission,
} from '../../../packages/shared/src/saas'

export function globalManagementGrants(current: readonly string[]): ManagerPermission[] {
  return managerPermissions.filter(permission => current.includes(permission))
}

export function collectionDelegations(rows: { collectionId: string; permission: CollectionManagementPermission }[]): CollectionDelegation[] {
  const byCollection = new Map<string, Set<CollectionManagementPermission>>()
  for (const { collectionId, permission } of rows) {
    const permissions = byCollection.get(collectionId) ?? new Set<CollectionManagementPermission>()
    permissions.add(permission)
    byCollection.set(collectionId, permissions)
  }
  return [...byCollection].map(([collectionId, permissions]) => ({
    collectionId,
    permissions: collectionManagementPermissions.filter(permission => permissions.has(permission)),
  }))
}

export function groupDelegations(rows: { groupId: string; permission: GroupManagementPermission }[]): GroupDelegation[] {
  const byGroup = new Map<string, Set<GroupManagementPermission>>()
  for (const { groupId, permission } of rows) {
    const permissions = byGroup.get(groupId) ?? new Set<GroupManagementPermission>()
    permissions.add(permission)
    byGroup.set(groupId, permissions)
  }
  return [...byGroup].map(([groupId, permissions]) => ({
    groupId,
    permissions: groupManagementPermissions.filter(permission => permissions.has(permission)),
  }))
}
