import type { Authoring, ContentState, LastChange } from '@testready/shared'
import { capabilities, type Scope } from '../access'

/** SQL: who last changed record `id` (a SQL expression) and when, from the audit log, as the JSON of a `LastChange`. */
export const lastChange = (id: string) => `(SELECT json_object('at', entry.created_at, 'agent', entry.agent_name,
    'by', (SELECT json_object('id', id, 'name', name) FROM memberships WHERE organization_id = ?1 AND id = entry.actor_id))
  FROM audit_log entry WHERE entry.organization_id = ?1 AND entry.target_id = ${id} ORDER BY entry.id DESC LIMIT 1)`

/** Where a draft at `revision` stands with what learners see. */
export const stateOf = ({ revision, publishedRevision }: { revision: number; publishedRevision: number | null }): ContentState =>
  publishedRevision === null ? 'draft' : publishedRevision === revision ? 'published' : 'changed'

/** `rows`, each with its state (`state`), its last change (read as `lastChange`) and what the session may do with it. */
export async function authored<Row extends { id: string; changed: string | null }>(scope: Scope, rows: readonly Row[], state: (row: Row) => ContentState): Promise<(Omit<Row, 'changed'> & Authoring)[]> {
  const held = rows.length ? await capabilities(scope, rows.map(row => row.id)) : new Map()
  return rows.map(row => ({ ...row, state: state(row), changed: row.changed ? JSON.parse(row.changed) as LastChange : null, can: held.get(row.id) ?? [] }))
}
