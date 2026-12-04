import { Hono } from 'hono'
import { getCookie } from 'hono/cookie'
import { newId, tutorLimits } from '@testready/shared'
import { collectionAccess, learningAccess, liveAccount } from '../platform/access-sql'
import { hostedRoute } from '../platform/authorization'
import { digest } from '../platform/digest'
import { payload, textField, trimmedText, uuid, type App, type RequestContext } from '../platform/http'
import { SESSION_COOKIE } from '../platform/identity'
import { lessonSpace, visibleLearningSpace, visibleLessonSpace } from '../platform/learning-visibility'
import { tutorOperations, type TutorSource } from './materials'

export const tutorControlRoutes = new Hono<App>()
const route = hostedRoute(tutorControlRoutes)
const liveRun = `id = ?3 AND user_id = ?1 AND expires_at > ?4 AND state = 'running'`
const tutorGrants = Object.entries(tutorOperations)
  .map(([kind, operation]) => `(kind = '${kind}' AND ${liveAccount('?1', learningAccess(operation), '?2')})`).join(' OR ')
const accessible = `(${tutorGrants}) AND
  (session_id IS NULL OR EXISTS (SELECT 1 FROM learning_sessions s WHERE s.id = session_id AND s.user_id = ?1))
  AND CASE kind
    WHEN 'search' THEN 1
    WHEN 'practice' THEN EXISTS (
      SELECT 1 FROM practice_answers p JOIN catalog_releases r ON r.id = p.release_id
      JOIN collections c ON c.id = r.collection_id
      WHERE p.user_id = ?1 AND p.attempt_id = resource_id AND p.question_id = active_tutor_runs.question_id AND ${collectionAccess('?1')}
    )
    WHEN 'personal' THEN EXISTS (SELECT 1 FROM personal_learning_spaces p WHERE p.id = resource_id AND p.user_id = ?1)
    WHEN 'lesson' THEN EXISTS (
      ${visibleLearningSpace(lessonSpace('resource_id'))}
      SELECT 1 FROM learning_lessons l JOIN collections c ON c.id = l.collection_id
      WHERE l.id = resource_id AND l.published_revision IS NOT NULL AND ${visibleLessonSpace}
        AND c.archived_at IS NULL AND ${collectionAccess('?1')}
    )
    WHEN 'space' THEN EXISTS (
      ${visibleLearningSpace('resource_id')}
      SELECT 1 FROM visible_learning_spaces v JOIN collections c ON c.id = v.collection_id
      WHERE c.archived_at IS NULL AND ${collectionAccess('?1')}
    )
  END`
const args = async (c: RequestContext) =>
  [c.get('actor').id, await digest(getCookie(c, SESSION_COOKIE)!), textField(c.req.param('id'), uuid), Date.now()] as const

route('POST', '/tutor/runs/:id/steers', 'session', async c => {
  const text = trimmedText((await payload(c)).text, tutorLimits.steerChars)
  const values = await args(c)
  const [result, run] = await c.env.DB.batch([
    c.env.DB.prepare(`INSERT INTO tutor_steers (id, run_id, user_id, text, created_at)
      SELECT ?5, id, user_id, ?6, ?4 FROM active_tutor_runs
      WHERE ${liveRun} AND ${accessible}
        AND (SELECT COUNT(*) FROM tutor_steers WHERE run_id = ?3) < ?7`)
      .bind(...values, newId(), text, tutorLimits.steers),
    c.env.DB.prepare(`SELECT 1 FROM active_tutor_runs WHERE ${liveRun} AND ${accessible}`).bind(...values),
  ])
  if (result.meta.changes) return c.body(null, 204)
  return run.results.length ? c.json({ error: 'tutor_steer_limit' }, 429) : c.json({ error: 'not_found' }, 404)
})

route('POST', '/tutor/runs/:id/stop', 'session', async c => {
  const result = await c.env.DB.prepare(`UPDATE active_tutor_runs SET state = 'stopped'
    WHERE ${liveRun} AND ${liveAccount('?1', '1', '?2')}`).bind(...await args(c)).run()
  return result.meta.changes ? c.body(null, 204) : c.json({ error: 'not_found' }, 404)
})

export function activeTutorRun(c: RequestContext, id: string, source: TutorSource, sessionId: string | undefined) {
  const { DB } = c.env
  const user = c.get('actor').id
  const kind = source.kind
  const resource = 'id' in source ? source.id : kind === 'practice' ? source.attemptId : kind === 'personal' ? source.spaceId : null
  const controller = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  let open = false

  async function checkStop(schedule = false) {
    try {
      const row = await DB.prepare('SELECT state FROM active_tutor_runs WHERE id = ? AND expires_at > ?')
        .bind(id, Date.now()).first<{ state: string }>()
      if (!row || row.state === 'stopped') controller.abort()
      else if (schedule && open && row.state === 'running') timer = setTimeout(() => void checkStop(true), tutorLimits.stopCheckMs)
    } catch {
      controller.abort()
    }
  }

  return {
    signal: controller.signal,
    checkStop,
    async start() {
      const inserted = await DB.prepare(`INSERT INTO active_tutor_runs (id, user_id, kind, expires_at, resource_id, question_id, session_id)
        SELECT ?3, ?1, ?4, ?5, ?6, ?7, ?8 WHERE ${liveAccount('?1', learningAccess(tutorOperations[kind]), '?2')}`)
        .bind(user, await digest(getCookie(c, SESSION_COOKIE)!), id, kind, Date.now() + tutorLimits.activeMs, resource, kind === 'practice' ? source.questionId : null, sessionId ?? null).run()
      if (!inserted.meta.changes) return false
      open = true
      timer = setTimeout(() => void checkStop(true), tutorLimits.stopCheckMs)
      return true
    },
    async claim() {
      const now = Date.now()
      const { results } = await DB.prepare(`UPDATE tutor_steers SET claimed_at = ?1
        WHERE run_id = ?2 AND user_id = ?3 AND claimed_at IS NULL
          AND EXISTS (SELECT 1 FROM active_tutor_runs WHERE id = ?2 AND state = 'running' AND expires_at > ?1)
        RETURNING id, text`).bind(now, id, user).all<{ id: string; text: string }>()
      return results.sort((a, b) => a.id.localeCompare(b.id)).map(row => row.text)
    },
    async seal() {
      const { results } = await DB.prepare(`UPDATE active_tutor_runs SET state = 'sealed'
        WHERE id = ?1 AND state = 'running' AND expires_at > ?2
          AND NOT EXISTS (SELECT 1 FROM tutor_steers WHERE run_id = ?1 AND claimed_at IS NULL)
        RETURNING id`).bind(id, Date.now()).all()
      if (!results.length) await checkStop()
      return results.length === 1
    },
    async close() {
      if (!open) return
      open = false
      clearTimeout(timer)
      await DB.prepare('DELETE FROM active_tutor_runs WHERE id = ?').bind(id).run()
    },
  }
}
