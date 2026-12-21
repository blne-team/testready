import { dayMs, lectureFeedbackLimits, pageLimits, type LectureFeedback, type LectureFeedbackInput } from '@testready/shared'
import { ownerAccess } from '../platform/access-sql'
import { pageOf } from '../platform/http'
import { lectureFrom, lectureRead } from '../platform/learning-visibility'
import { onLessonPage } from '../platform/lesson-pages'
import { AccountRepository, cursorOf, type KeysetCursor } from '../platform/request'

type FeedbackRow = Omit<LectureFeedback, 'learning' | 'lecture'> & { learningId: string; learningTitle: string; lectureId: string; lectureTitle: string }
/** Why feedback was not kept: the lecture was published again since the learner read it, or the place is not in it. */
type FeedbackRefusal = 'changed' | 'invalid' | 'limit'

/**
 * Learners' feedback on the lectures of staff learnings (`lecture_feedback`): sent by a learner who can read the lecture,
 * at most `lectureFeedbackLimits.perDay` an account in a UTC day, and read by the site's owner without who sent it.
 */
export class LectureFeedbackStore extends AccountRepository {
  /**
   * Keeps feedback `id` (the browser's, one per draft, so a retry is recognised) on lecture `lectureId` of staff learning
   * `learningId`, at the published revision the learner read and a place in its lesson: page `page` (from 1) and at most
   * the steps that page has. Null when the learner cannot read the lecture.
   */
  async send(learningId: string, lectureId: string, id: string, { kind, message, revision, page, step }: LectureFeedbackInput):
    Promise<'sent' | FeedbackRefusal | null> {
    // ?1 the learner, ?2 their session, ?3 the lecture, ?4 its learning, ?5 the start of the UTC day, ?6 the feedback,
    // ?7 the revision, ?8 the page and ?9 the step.
    const now = Date.now()
    const args = [...await this.args(), lectureId, learningId, Math.floor(now / dayMs) * dayMs, id, revision, page, step] as const
    const reached = `l.id = ?3 AND l.learning_id = ?4 AND g.owner_id IS NULL AND ${lectureRead()}`
    const placed = `EXISTS (SELECT 1 FROM lecture_pages page WHERE ${onLessonPage('page', 'l.id', 'publication')}
      AND page.position = ?8 - 1 AND ?9 <= json_array_length(page.page, '$.steps'))`
    const sentToday = '(SELECT count(*) FROM lecture_feedback sent WHERE sent.user_id = ?1 AND sent.created_at >= ?5)'
    const result = await this.db.prepare(`INSERT INTO lecture_feedback (id, user_id, lecture_id, revision, page, step, kind, message, created_at)
      SELECT ?6, ?1, l.id, ?7, ?8, ?9, ?10, ?11, ?12 ${lectureFrom}
      WHERE ${reached} AND l.published_revision = ?7 AND ${placed} AND ${sentToday} < ?13
      ON CONFLICT(id) DO NOTHING`).bind(...args, kind, message, now, lectureFeedbackLimits.perDay).run()
    if (result.meta.changes === 1) return 'sent'
    const found = await this.db.prepare(`SELECT l.published_revision AS published, ${placed} AS placed, ${sentToday} AS sent,
        EXISTS (SELECT 1 FROM lecture_feedback kept WHERE kept.id = ?6 AND kept.user_id = ?1) AS kept
      ${lectureFrom} WHERE ${reached}`).bind(...args).first<{ published: number; placed: number; sent: number; kept: number }>()
    if (!found) return null
    if (found.kept) return 'sent'
    if (found.published !== revision) return 'changed'
    if (!found.placed) return 'invalid'
    return found.sent >= lectureFeedbackLimits.perDay ? 'limit' : 'changed'
  }

  /** A page of every learner's feedback on the lectures of staff learnings, newest first, after `cursor`, for the owner. */
  async list(cursor: KeysetCursor | null) {
    const { results } = await this.db.prepare(`SELECT f.id, f.kind, f.message, f.revision, f.page, f.step, f.created_at AS createdAt,
        g.id AS learningId, COALESCE(json_extract(g.publication, '$.title'), json_extract(g.draft, '$.title')) AS learningTitle,
        l.id AS lectureId, COALESCE(json_extract(l.publication, '$.title'), json_extract(l.draft, '$.title')) AS lectureTitle
      FROM lecture_feedback f JOIN learning_lectures l ON l.id = f.lecture_id JOIN learnings g ON g.id = l.learning_id
      WHERE ${ownerAccess('?1', '?2')} AND g.owner_id IS NULL ${cursor ? 'AND (f.created_at, f.id) < (?3, ?4)' : ''}
      ORDER BY f.created_at DESC, f.id DESC LIMIT ${pageLimits.lectureFeedback + 1}`)
      .bind(...await this.args(), ...(cursor ? [cursor.time, cursor.id] : [])).all<FeedbackRow>()
    const { page, last } = pageOf(results, pageLimits.lectureFeedback)
    return {
      feedback: page.map(({ learningId, learningTitle, lectureId, lectureTitle, ...row }): LectureFeedback =>
        ({ ...row, learning: { id: learningId, title: learningTitle }, lecture: { id: lectureId, title: lectureTitle } })),
      nextCursor: last ? cursorOf(last.createdAt, last.id) : null,
    }
  }
}
