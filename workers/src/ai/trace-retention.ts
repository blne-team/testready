import { aiTraceRetentionLimits, type AiTraceRetention } from '../../../packages/shared/src/hosted-ai'
import { liveAccount, siteStaffAccess } from '../platform/access-sql'
import { digest } from '../platform/digest'

/** The site's retention for tutor run records and saved conversations. Revision 0 means the default is in effect. */
export async function readTraceRetention(db: D1Database): Promise<AiTraceRetention> {
  const row = await db.prepare('SELECT retention_days AS days, revision FROM ai_trace_settings WHERE id = 1').first<AiTraceRetention>()
  return row ?? { days: aiTraceRetentionLimits.defaultDays, revision: 0 }
}

/** Saves a new retention if `revision` is current and the session may edit AI settings; audits the change in the same batch. */
export async function updateTraceRetention(db: D1Database, { days, revision }: AiTraceRetention, actorId: string, session: string) {
  const [updated] = await db.batch([
    db.prepare(`INSERT INTO ai_trace_settings (id, retention_days, revision)
      SELECT 1, ?1, ?2 + 1 WHERE COALESCE((SELECT revision FROM ai_trace_settings WHERE id = 1), 0) = ?2
        AND ${liveAccount('?3', siteStaffAccess('ai.config.write'), '?4')}
      ON CONFLICT(id) DO UPDATE SET retention_days = excluded.retention_days, revision = excluded.revision`)
      .bind(days, revision, actorId, await digest(session)),
    db.prepare(`INSERT INTO manager_audit (actor_id, action, target_id, detail, created_at)
      SELECT ?, 'ai.trace_retention_updated', 'ai_trace_settings', ?, ? WHERE changes() = 1`)
      .bind(actorId, JSON.stringify({ days }), Date.now()),
  ])
  return updated!.meta.changes === 1
}
