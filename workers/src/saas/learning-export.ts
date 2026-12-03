import { getCookie } from 'hono/cookie'
import type { LearningExportRecord } from '../../../packages/shared/src/learning'
import { liveAccount } from './access-sql'
import { digest } from './digest'
import type { RequestContext } from './http'
import { SESSION_COOKIE } from './identity'

export async function exportLearning(c: RequestContext, after: string) {
  const accountId = c.get('actor').id
  const session = await digest(getCookie(c, SESSION_COOKIE)!)
  const pageSize = 8
  const { results } = await c.env.DB.prepare(`WITH owned AS (
      SELECT ?1 AS id WHERE ${liveAccount('?1', '1', '?2')}
    ), spaces AS (
      SELECT p.id, p.title FROM owned JOIN personal_learning_spaces p ON p.user_id = owned.id
    ), personal_records AS (
      SELECT 'space:' || id AS cursor, json_object('kind', 'space', 'id', id, 'title', title) AS data FROM spaces
      UNION ALL SELECT 'source:' || s.id, json_object('kind', 'source', 'id', s.id, 'spaceId', s.space_id,
        'title', s.title, 'sections', json(s.sections)) FROM spaces JOIN personal_learning_sources s ON s.space_id = spaces.id
      UNION ALL SELECT 'canvas:' || b.id, json_object('kind', 'canvas', 'id', b.id, 'spaceId', b.space_id,
        'title', b.title, 'goal', b.goal, 'items', json(b.items)) FROM spaces JOIN personal_learning_canvases b ON b.space_id = spaces.id
    ), guided_records AS (
      SELECT 'lesson_canvas:' || b.lesson_id AS cursor, json_object('kind', 'lesson_canvas', 'lessonId', b.lesson_id,
        'items', json(b.items)) AS data FROM owned JOIN learning_canvases b ON b.user_id = owned.id
      UNION ALL SELECT 'space_note:' || n.space_id, json_object('kind', 'space_note', 'spaceId', n.space_id,
        'body', n.body) FROM owned JOIN learning_space_notes n ON n.user_id = owned.id
      UNION ALL SELECT 'progress:' || p.lesson_id, json_object('kind', 'progress', 'lessonId', p.lesson_id,
        'revision', p.revision, 'completed', json(CASE p.completed WHEN 1 THEN 'true' ELSE 'false' END))
        FROM owned JOIN learning_progress p ON p.user_id = owned.id
    ), records AS (SELECT * FROM personal_records UNION ALL SELECT * FROM guided_records)
    SELECT cursor, data FROM records WHERE cursor > ?3 ORDER BY cursor LIMIT ?4`)
    .bind(accountId, session, after, pageSize + 1).all<{ cursor: string; data: string }>()
  const page = results.slice(0, pageSize)
  return { accountId, records: page.map(row => JSON.parse(row.data) as LearningExportRecord), nextCursor: results.length > pageSize ? page.at(-1)!.cursor : null }
}
