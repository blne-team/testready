import type { MemberAuditDetails, PlatformAuditDetails } from '@testready/shared'
import { AuditSql } from '../platform/audit'
import { actingAgent, actingMember } from './rule'

/** When an entry is written: SQL over `args`, evaluated after the statements before it, over the rows of `from`. */
export interface AuditWhen { sql: string; args?: readonly unknown[]; from?: string }
/** By default an entry is written when the statement right before it changed something. */
const changed: AuditWhen = { sql: 'changes() > 0' }

type Entry<Details, A extends keyof Details> = A extends keyof Details ? { action: A; target: string | AuditSql<string> } & (null extends Details[A]
  ? { detail?: null } : { detail: Details[A] | AuditSql<Details[A]> }) : never
export type PlatformEntry = Entry<PlatformAuditDetails, keyof PlatformAuditDetails>

export type OrganizationAuditDetails = MemberAuditDetails

/** The parts of an entry that are values become parameters from `?first`; SQL parts are read from the entry's rows. */
function parts(entry: { target: string | AuditSql<string>; detail?: object | null }, first: number) {
  const args: unknown[] = []
  const part = (value: unknown) => value instanceof AuditSql ? value.sql : `?${first + args.push(value ?? null) - 1}`
  const detail = entry.detail instanceof AuditSql || !entry.detail ? entry.detail : JSON.stringify(entry.detail)
  return { target: part(entry.target), detail: part(detail), args }
}

/**
 * The statement that records `entry` in the organization's audit log, in the batch of the change it records. Its `?1` and
 * `?2` are the organization and the session, and those of `when` follow. The member behind the session made the change,
 * and the agent they acted through is named, unless `actor` names the member, as when they are only now joining.
 */
export function organizationAudit<A extends keyof OrganizationAuditDetails>(db: D1Database, scope: { organization: string; session: string },
  entry: Entry<OrganizationAuditDetails, A> & { actor?: string }, when: AuditWhen = changed) {
  const whenArgs = when.args ?? []
  const { target, detail, args } = parts(entry, whenArgs.length + 5)
  const at = whenArgs.length + 3
  return db.prepare(`INSERT INTO audit_log (organization_id, actor_id, agent_id, agent_name, action, target_id, detail, created_at)
    SELECT ?1, ${entry.actor ? `?${at + 2 + args.length}` : actingMember}, ${actingAgent}, (SELECT client_name FROM agent_connections WHERE organization_id = ?1 AND id = ${actingAgent}),
      ?${at}, ${target}, ${detail}, ?${at + 1} FROM ${when.from ?? '(SELECT 1)'} WHERE ${when.sql}`)
    .bind(scope.organization, scope.session, ...whenArgs, entry.action, Date.now(), ...args, ...entry.actor ? [entry.actor] : [])
}

/** The statement that records `entry`, made by account `actor`, in the platform's audit log; the parameters of `when` begin at `?1`. */
export function platformAudit<A extends keyof PlatformAuditDetails>(db: D1Database, actor: string, entry: Entry<PlatformAuditDetails, A>, when: AuditWhen = changed) {
  const whenArgs = when.args ?? []
  const { target, detail, args } = parts(entry, whenArgs.length + 4)
  const at = whenArgs.length + 1
  return db.prepare(`INSERT INTO platform_audit (actor_id, action, target_id, detail, created_at)
    SELECT ?${at}, ?${at + 1}, ${target}, ${detail}, ?${at + 2} FROM ${when.from ?? '(SELECT 1)'} WHERE ${when.sql}`)
    .bind(...whenArgs, actor, entry.action, Date.now(), ...args)
}
