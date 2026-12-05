import type { AiTraceRetention } from '@testready/shared'
import { liveAccount } from './access-sql'
import { auditStatement } from './audit'

/**
 * The site's retention for tutor run records and saved conversations, in days: one seeded row (schema.sql) that only an
 * owner changes. Read it in SQL through `traceRetentionDays`, or with its revision through `readTraceRetention`.
 */
export const traceRetentionDays = '(SELECT retention_days FROM ai_trace_settings WHERE id = 1)'

export async function readTraceRetention(db: D1Database): Promise<AiTraceRetention> {
  return (await db.prepare('SELECT retention_days AS days, revision FROM ai_trace_settings WHERE id = 1').first<AiTraceRetention>())!
}

/** Saves a new retention if `revision` is current and the session belongs to an owner; audits the change in the same batch. */
export async function updateTraceRetention(db: D1Database, { days, revision }: AiTraceRetention, actor: string, session: string) {
  const [updated] = await db.batch([
    db.prepare(`UPDATE ai_trace_settings SET retention_days = ?1, revision = revision + 1
      WHERE id = 1 AND revision = ?2 AND ${liveAccount('?3', "actor.role = 'owner'", '?4')}`)
      .bind(days, revision, actor, session),
    auditStatement(db, { actor, session, action: 'ai.trace_retention_updated', target: 'ai_trace_settings', detail: JSON.stringify({ days }) }),
  ])
  return updated!.meta.changes === 1
}
