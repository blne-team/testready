import {
  collectionManagementPermissions, groupManagementPermissions, managerPermissions,
  type AccountRole, type CollectionDelegation, type GroupDelegation, type ManagerPermission,
} from '@testready/shared'

/**
 * An account's manager grants, read in SQL as JSON and decoded here. Only managers hold grants; owners have every
 * permission by role and learners none, so the decoders return nothing for them.
 */
export const grantColumns = {
  /** Site-wide manager permissions: a JSON array of permissions. */
  global: (account: string) => `(SELECT json_group_array(permission) FROM management_grants WHERE user_id = ${account} AND group_id IS NULL)`,
  /** Group delegations: a JSON array of `{ groupId, permission }`. */
  groups: (account: string) => `(SELECT json_group_array(json_object('groupId', group_id, 'permission', permission))
    FROM management_grants WHERE user_id = ${account} AND group_id IS NOT NULL)`,
  /** Collection delegations: a JSON array of `{ collectionId, permission }`. */
  collections: (account: string) => `(SELECT json_group_array(json_object('collectionId', collection_id, 'permission', permission))
    FROM collection_management_grants WHERE user_id = ${account})`,
}

/** The site-wide manager permissions in a `grantColumns.global` value, in `managerPermissions` order. */
export function managerGrants(role: AccountRole, json: string): ManagerPermission[] {
  if (role !== 'manager') return []
  const granted: readonly string[] = JSON.parse(json)
  return managerPermissions.filter(permission => granted.includes(permission))
}

/** The group delegations in a `grantColumns.groups` value. */
export function groupDelegations(role: AccountRole, json: string): GroupDelegation[] {
  return delegations(role, json, 'groupId', groupManagementPermissions).map(([groupId, permissions]) => ({ groupId, permissions }))
}

/** The collection delegations in a `grantColumns.collections` value. */
export function collectionDelegations(role: AccountRole, json: string): CollectionDelegation[] {
  return delegations(role, json, 'collectionId', collectionManagementPermissions).map(([collectionId, permissions]) => ({ collectionId, permissions }))
}

/** Grant rows grouped by the record they delegate, each record's permissions in `order`. */
function delegations<P extends string>(role: AccountRole, json: string, key: 'groupId' | 'collectionId', order: readonly P[]): [string, P[]][] {
  if (role !== 'manager') return []
  const byRecord = new Map<string, Set<string>>()
  for (const row of JSON.parse(json) as Record<string, string>[]) {
    const permissions = byRecord.get(row[key]!) ?? new Set<string>()
    permissions.add(row.permission!)
    byRecord.set(row[key]!, permissions)
  }
  return [...byRecord].map(([id, permissions]) => [id, order.filter(permission => permissions.has(permission))])
}
