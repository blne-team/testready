import type { Scope } from './access'
import { organizationAudit } from './audit'
import { actingMember } from './sql/rule'

/** Begins a statement that names the acting member more than once, as `me`, so SQL finds them once. */
export const withMe = `WITH acting AS (SELECT ${actingMember} AS id)`
/** SQL for the acting member's id in a statement that begins with `withMe`. */
export const me = '(SELECT id FROM acting)'

/**
 * A repository acts in one organization, in one session. Its statements begin with the organization as ?1 and the
 * session's digest as ?2, which the access rule reads; their own arguments follow from ?3. It is never told who the
 * member is: SQL finds them from the session.
 */
export abstract class ScopedRepository {
  constructor(protected readonly scope: Scope) {}

  protected get db() { return this.scope.db }

  protected prepare(sql: string, ...args: unknown[]) {
    return this.db.prepare(sql).bind(this.scope.organization, this.scope.session, ...args)
  }

  /** The audit entry of a change, for the change's batch; the arguments of `when` begin at ?3. */
  protected audit(entry: Parameters<typeof organizationAudit>[2], when?: Parameters<typeof organizationAudit>[3]) {
    return organizationAudit(this.db, this.scope, entry, when)
  }
}
