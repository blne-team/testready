import { isCollectionManagementPermission, type AuditAction, type GroupManagementPermission, type ManagerPermission } from '@testready/shared'
import type { AuditChange } from '../platform/audit'
import { AccountRepository } from '../platform/request'
import { collectionStaffAccess, groupStaffAccess, liveAccount, ownerRole, siteStaffAccess } from '../platform/access-sql'

/**
 * What a staff write needs: a manager permission held account-wide (or a collection permission, also delegated for
 * `collection`), the owner role, or a group permission for one group.
 */
type AccessScope = ManagerPermission | 'owner' | { permission: GroupManagementPermission; groupId: string }

/** Whether every group of the JSON array bound first exists; the array's length is bound second. */
export const groupsExist = '(SELECT COUNT(*) FROM learner_groups WHERE id IN (SELECT value FROM json_each(?))) = ?'
/** The viewer, bound as the account and its session, while the account is live. */
export const viewer = `WITH viewer AS (SELECT u.id, u.role FROM users u WHERE u.id = ? AND ${liveAccount('u.id')})`

/** The repositories of the manager workspace: each write checks the actor's staff access in the statement that makes it. */
export abstract class StaffRepository extends AccountRepository {
  protected async accessFor(scope: AccessScope, condition = '1', collection?: string) {
    const access = scope === 'owner' ? ownerRole : typeof scope === 'string'
      ? collection && isCollectionManagementPermission(scope) ? collectionStaffAccess(scope, collection) : siteStaffAccess(scope)
      : groupStaffAccess(scope.permission, '?')
    return {
      sql: liveAccount('?', `(${access}) AND (${condition})`),
      args: [this.actor, await this.session, ...(typeof scope === 'object' ? [scope.groupId] : [])],
    }
  }

  /** Runs `statement`, which returns the row it changes, and the audit entry for `change`: that row, or null when it changed none. */
  protected async saved<T, A extends AuditAction>(statement: D1PreparedStatement, change: AuditChange<A>) {
    const [updated] = await this.db.batch<T>([statement, await this.audit(change)])
    return updated!.results[0] ?? null
  }
}
