import { tutorLimits, type TutorKind } from '@testready/shared'
import { learningAccess, liveAccount } from '../platform/access-sql'
import type { RequestContext } from '../platform/http'
import { sessionDigest } from '../platform/identity'
import { tutorOperations } from './materials'

/**
 * The controls of one active tutor run in conversation `conversationId` (`active_tutor_runs`): the learner's steers,
 * claimed between tool rounds, and stop, which aborts inference. The routes that post them are the conversation store's.
 */
export function activeTutorRun(c: RequestContext, id: string, kind: TutorKind, conversationId: string) {
  const { DB } = c.env
  const user = c.get('actor').id
  const controller = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  let open = false

  /**
   * Aborts the run once the learner stopped it or it expired. A failed read leaves the run going and fails the caller: the
   * run's own checks then end it with the error, and the scheduled check logs it and checks again.
   */
  async function checkStop(schedule = false) {
    const row = await DB.prepare('SELECT state FROM active_tutor_runs WHERE id = ? AND expires_at > ?')
      .bind(id, Date.now()).first<{ state: string }>()
    if (!row || row.state === 'stopped') controller.abort()
    else if (schedule && open && row.state === 'running') scheduleCheck()
  }
  function scheduleCheck() {
    timer = setTimeout(() => void checkStop(true).catch(error => {
      console.error('TestReady could not check whether a tutor run was stopped', error)
      if (open) scheduleCheck()
    }), tutorLimits.stopCheckMs)
  }

  return {
    signal: controller.signal,
    checkStop,
    async start() {
      const inserted = await DB.prepare(`INSERT INTO active_tutor_runs (id, user_id, kind, conversation_id, expires_at)
        SELECT ?3, ?1, ?4, ?5, ?6 WHERE ${liveAccount('?1', learningAccess(tutorOperations[kind]), '?2')}`)
        .bind(user, await sessionDigest(c), id, kind, conversationId, Date.now() + tutorLimits.activeMs).run()
      if (!inserted.meta.changes) return false
      open = true
      scheduleCheck()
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
