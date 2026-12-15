import type { AuditAction, ManagerPermission } from '@testready/shared'
import { liveAccount, ownerRole, siteStaffAccess } from './access-sql'
import { auditStatement, type AuditChange, type AuditEntry } from './audit'
import type { RequestContext } from './http'
import { sessionDigest } from './identity'

/** Who saves a site setting: the account and the digest of the session it acts in. */
export interface SettingEditor {
  actor: string
  session: string
}

/** The request's signed-in account as the editor of a setting. */
export const editorOf = async (c: RequestContext): Promise<SettingEditor> => ({ actor: c.get('actor').id, session: await sessionDigest(c) })

/**
 * Saves a site setting, one of the singleton rows (`id = 1`, seeded by schema.sql) that carry a revision: writes `values`
 * (column to value) into `table`'s row and moves its revision on, when the editor read revision `revision`, the editor's
 * session is live with `access` (the owner role, or a manager permission held account-wide) and `condition` (SQL over its
 * `args`) holds; records `change` in the audit log in the same batch. Whether it saved.
 */
export async function saveSiteSetting<A extends AuditAction>(db: D1Database, editor: SettingEditor, setting: {
  table: string
  values: Record<string, unknown>
  revision: number
  access: 'owner' | ManagerPermission
  condition?: { sql: string; args: readonly unknown[] }
}, change: AuditChange<A>) {
  const columns = Object.keys(setting.values)
  const access = setting.access === 'owner' ? ownerRole : siteStaffAccess(setting.access)
  const condition = setting.condition ?? { sql: '1', args: [] }
  const [updated] = await db.batch([
    db.prepare(`UPDATE ${setting.table} SET ${columns.map(column => `${column} = ?`).join(', ')}, revision = revision + 1
      WHERE id = 1 AND revision = ? AND ${liveAccount('?', access, '?')} AND (${condition.sql})`)
      .bind(...Object.values(setting.values), setting.revision, editor.actor, editor.session, ...condition.args),
    auditStatement(db, { ...change, ...editor } as AuditEntry<A>),
  ])
  return updated!.meta.changes === 1
}

/**
 * The statements that save one account's or group's row of a setting table (`row.table`, keyed by `row.key`, for the
 * record `row.parent` selects as `?1`) when the row is still `expected` (all its columns as the editor read them; null for
 * none) and the editor's session is live with `row.access` (the owner role, or every listed manager permission held
 * account-wide): `values` (null removes the row), with `change` in the audit log. The guard of each statement is the same,
 * so the audit entry goes only with a change; the first statement's changes say whether it saved.
 */
export function settingRowWrite<A extends AuditAction>(db: D1Database, { actor, session }: SettingEditor,
  row: { table: string; key: string; id: string; parent: string; access: 'owner' | readonly ManagerPermission[] },
  values: Record<string, number> | null, expected: Record<string, number | null> | null, change: AuditChange<A>) {
  const columns = Object.keys(values ?? expected ?? {})
  const stored = (column: string) => `(SELECT ${column} FROM ${row.table} WHERE ${row.key} = ?1)`
  const current = columns.map((column, index) => `${stored(column)} IS ?${index + 4}`).join(' AND ')
  const access = row.access === 'owner' ? ownerRole : row.access.map(permission => siteStaffAccess(permission)).join(' AND ')
  const guard = `EXISTS (${row.parent}) AND ${current || `NOT EXISTS (SELECT 1 FROM ${row.table} WHERE ${row.key} = ?1)`}
    AND ${liveAccount('?2', access, '?3')}`
  const args = [row.id, actor, session, ...columns.map(column => expected?.[column] ?? null)]
  const write = values === null
    ? db.prepare(`DELETE FROM ${row.table} WHERE ${row.key} = ?1 AND ${guard}`).bind(...args)
    : db.prepare(`INSERT INTO ${row.table} (${row.key}, ${columns.join(', ')}) SELECT ?1, ${columns.map((_, index) => `?${index + 4 + columns.length}`).join(', ')}
        WHERE ${guard} ON CONFLICT(${row.key}) DO UPDATE SET ${columns.map(column => `${column} = excluded.${column}`).join(', ')}`)
      .bind(...args, ...columns.map(column => values[column]))
  return [write, auditStatement(db, { ...change, actor, session } as AuditEntry<A>)] as const
}
