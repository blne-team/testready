/** A manager audit log entry: who acted, what they did, to which record, with optional detail (usually JSON). */
export interface AuditEntry {
  /** The account that acted. */
  actor: string
  /** The digest of the session it acted in, which names the connected agent when an agent acted for the account. */
  session: string
  action: string
  target: string
  detail?: string | null
}

/**
 * When an entry is written: SQL over its own `args`, numbered ?1…?n (or plain `?` placeholders), evaluated in the batch
 * after the statements before it.
 */
export interface AuditCondition {
  sql: string
  args?: readonly unknown[]
}

/** The default condition: the statement just before the entry in the batch changed at least one row. */
export const changedRows: AuditCondition = { sql: 'changes() > 0' }

/** The connected agent of the session whose digest is `session` (a SQL expression), or NULL when a person acted. */
export const auditAgentName = (session: string) => `(SELECT agent_client_name FROM sessions WHERE token_digest = ${session})`

/**
 * The statement that records `entry` in the manager audit log, to run in a D1 batch right after the change it records,
 * so the entry exists exactly when the change was made. It is written only when `when` holds (by default, when the
 * previous statement changed rows), and names the connected agent from the session, if an agent acted.
 *
 *   db.batch([change, auditStatement(db, { actor, session, action: 'group.renamed', target: id, detail: name })])
 */
export function auditStatement(db: D1Database, entry: AuditEntry, when: AuditCondition = changedRows): D1PreparedStatement {
  const args = when.args ?? []
  const param = (index: number) => `?${args.length + index}`
  // The condition comes first in the text, so its own placeholders keep their numbers.
  return db.prepare(`WITH audited AS (SELECT 1 WHERE ${when.sql})
    INSERT INTO manager_audit (actor_id, agent_name, action, target_id, detail, created_at)
    SELECT ${param(1)}, ${auditAgentName(param(2))}, ${param(3)}, ${param(4)}, ${param(5)}, ${param(6)} FROM audited`)
    .bind(...args, entry.actor, entry.session, entry.action, entry.target, entry.detail ?? null, Date.now())
}
