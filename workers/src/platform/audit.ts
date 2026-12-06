import type { AuditAction, AuditDetails } from '@testready/shared'

/** A SQL expression for a part of an audit entry that is read from the rows the entry is written over. */
export class AuditSql<T = unknown> {
  declare private readonly value: T
  constructor(readonly sql: string) {}
}

/** A SQL expression over the entry's rows (see `AuditCondition.from`), such as the id of the row a change touched. */
export const auditSql = (sql: string) => new AuditSql<string>(sql)

/** The detail of action `A` as a JSON object built in SQL: one SQL expression per field of the action's detail. */
export function auditDetailSql<A extends AuditAction>(fields: { [K in keyof NonNullable<AuditDetails[A]>]-?: string }) {
  return new AuditSql<AuditDetails[A]>(`json_object(${Object.entries(fields).map(([key, sql]) => `'${key}', ${sql}`).join(', ')})`)
}

/**
 * What an audit log entry records: what was done and to which record, and the detail its action records (`AuditDetails`).
 * The target and detail are values, or SQL read from the entry's rows.
 */
export type AuditChange<A extends AuditAction> = { action: A; target: string | AuditSql<string> } & (null extends AuditDetails[A]
  ? { detail?: AuditDetails[A] | AuditSql<AuditDetails[A]> }
  : { detail: AuditDetails[A] | AuditSql<AuditDetails[A]> })

/**
 * A manager audit log entry: the change, who made it, and the digest of the session they acted in, which names the
 * connected agent when an agent acted for the account.
 */
export type AuditEntry<A extends AuditAction> = AuditChange<A> & { actor: string; session: string }

/**
 * When an entry is written: SQL over its own `args`, numbered ?1…?n (or plain `?` placeholders), evaluated in the batch
 * after the statements before it, over the rows of `from` (a table or a join; by default one row). SQL parts of the entry
 * read those rows, and may use the condition's placeholders when it numbers them.
 */
export interface AuditCondition {
  sql: string
  args?: readonly unknown[]
  from?: string
}

/** The connected agent of the session whose digest is `session` (a SQL expression), or NULL when a person acted. */
const auditAgentName = (session: string) => `(SELECT agent_client_name FROM sessions WHERE token_digest = ${session})`

/**
 * The statement that records `entry` in the manager audit log, to run in a D1 batch beside the change it records, so the
 * entry exists exactly when the change was made: by default right after it, written when it changed rows. An entry for a
 * deletion runs before it, over the row it deletes, so that the entry can keep what the row was.
 *
 *   db.batch([change, auditStatement(db, { actor, session, action: 'group.renamed', target: id, detail: { name } })])
 */
export function auditStatement<A extends AuditAction>(db: D1Database, entry: AuditEntry<A>, when: AuditCondition = { sql: 'changes() > 0' }): D1PreparedStatement {
  const args = when.args ?? []
  const param = (index: number) => `?${args.length + index}`
  const { target } = entry
  const detail = entry.detail ?? null
  const values: unknown[] = [entry.actor, entry.session, entry.action, Date.now()]
  const value = (part: unknown, sql: string) => part instanceof AuditSql ? sql : (values.push(part), param(values.length))
  const targetValue = value(target, 'audited.target')
  const detailValue = value(detail instanceof AuditSql || detail === null ? detail : JSON.stringify(detail), 'audited.detail')
  // The condition's own SQL comes first in the text, so its plain placeholders keep their numbers.
  return db.prepare(`WITH audited AS (SELECT ${target instanceof AuditSql ? target.sql : 'NULL'} AS target,
      ${detail instanceof AuditSql ? detail.sql : 'NULL'} AS detail FROM ${when.from ?? '(SELECT 1)'} WHERE ${when.sql})
    INSERT INTO manager_audit (actor_id, agent_name, action, target_id, detail, created_at)
    SELECT ${param(1)}, ${auditAgentName(param(2))}, ${param(3)}, ${targetValue}, ${detailValue}, ${param(4)} FROM audited`)
    .bind(...args, ...values)
}
