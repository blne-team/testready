import type { AiTraceRetention } from '@testready/shared'
import { read, readAlone } from './reads'
import { saveSiteSetting, type SettingEditor } from './site-settings'

/**
 * The site's retention for tutor run records (traces and saved run content), in days: one seeded row (schema.sql) that only an
 * owner changes. Read it in SQL through `traceRetentionDays`, or with its revision through `traceRetentionRead`.
 */
export const traceRetentionDays = '(SELECT retention_days FROM ai_trace_settings WHERE id = 1)'

export const traceRetentionRead = (db: D1Database) =>
  read(db.prepare('SELECT retention_days AS days, revision FROM ai_trace_settings WHERE id = 1'), ([row]: AiTraceRetention[]) => row!)

export const readTraceRetention = (db: D1Database) => readAlone(traceRetentionRead(db))

/** Saves a new retention if `revision` is current and the session belongs to an owner, audited (`saveSiteSetting`). */
export const updateTraceRetention = (db: D1Database, editor: SettingEditor, { days, revision }: AiTraceRetention) =>
  saveSiteSetting(db, editor, { table: 'ai_trace_settings', revision, access: 'owner', values: { retention_days: days } },
    { action: 'ai.trace_retention_updated', target: 'ai_trace_settings', detail: { days } })
