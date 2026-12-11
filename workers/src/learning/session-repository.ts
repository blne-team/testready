import {
  learningSessionLimits, type LearningSessionInput, type LearningSessionSources, type LearningSessionSummary, type LearningSessionTurn,
  type RecentLearningSession,
} from '@testready/shared'
import { learningAccess, liveAccount } from '../platform/access-sql'

import type { RequestContext } from '../platform/http'
import { sessionDigest } from '../platform/identity'
import { readableLearning, visibleLecture } from '../platform/learning-visibility'
import { consentedSteers } from '../tutor/run'
import type { MaterialVersion } from '../tutor/materials'
import { evidenceReadable } from './repository'
import { AccountRepository, type KeysetCursor } from '../platform/request'

const summaryFields = `s.id, s.learning_id AS learningId, s.title, s.goal, s.lecture_id AS lectureId, s.board_id AS boardId,
  s.updated_at AS updatedAt`
/**
 * Learning ?3 is readable by the learner ?1, signed in with session ?2, with the grants `operation` needs: through its
 * collection's audience, since study chats are the tutor's and a preview does not include it.
 */
const learningOpen = (operation: 'learning.read' | 'ai.learning_explain') => `EXISTS (SELECT 1 FROM learnings g
  JOIN collections c ON c.id = g.collection_id WHERE g.id = ?3 AND ${readableLearning('g', 'c', '?1', 'audience')})
  AND ${liveAccount('?1', learningAccess(operation), '?2')}`
/** Lecture `id` of learning ?3 is published where learners see it. */
const lectureInLearning = (id: string) => `EXISTS (SELECT 1 FROM learning_lectures l WHERE l.id = ${id} AND l.learning_id = ?3 AND ${visibleLecture()})`

/**
 * The learner's latest titled sessions across the learnings they can read, named by their learning and their lecture or
 * board. A session about a lecture that is no longer published is left out.
 */
export async function recentLearningSessions(c: RequestContext): Promise<RecentLearningSession[]> {
  const { results } = await c.env.DB.prepare(`SELECT ${summaryFields}, json_extract(g.publication, '$.title') AS learningTitle,
      COALESCE(json_extract(l.publication, '$.title'), b.title) AS anchorTitle
    FROM learning_sessions s JOIN learnings g ON g.id = s.learning_id JOIN collections c ON c.id = g.collection_id
    LEFT JOIN learning_lectures l ON l.id = s.lecture_id
    LEFT JOIN learning_boards b ON b.id = s.board_id
    WHERE s.user_id = ?1 AND ${readableLearning('g', 'c', '?1', 'audience')} AND ${liveAccount('?1', learningAccess('learning.read'), '?2')}
      AND (s.lecture_id IS NULL OR ${visibleLecture()})
    ORDER BY s.updated_at DESC, s.id DESC LIMIT ?3`)
    .bind(c.get('actor').id, await sessionDigest(c), learningSessionLimits.recent)
    .all<RecentLearningSession>()
  return results
}

export interface StoredSessionTurn extends LearningSessionTurn {
  evidence: MaterialVersion[]
  sources: LearningSessionSources
  /** The lecture revision a lecture chat's turn was taught from; null in a chat about the learning or a board. */
  revision: number | null
  guideRevision: number | null
  requestDigest: string
  /** Whether the turn still rests on what it was taught from (`turnAccess`), so the learner may read its reply. */
  readable: boolean
}

/**
 * Whether a turn of session `s` in learning ?3 still rests on what it was taught from, for the learner ?1: a lecture chat's
 * lecture is still published at `revision` (a chat about the learning or a board has none), the learning's guide is still
 * at `guideRevision`, and every piece of `evidence` is a section the lecture (or the learning) cites that the learner can
 * still read, or the learner's own material in the learning. A turn is recorded only when it holds, and its reply is read
 * back only while it holds.
 */
function turnAccess(revision: string, guideRevision: string, evidence: string) {
  const teaching = `(CASE WHEN s.lecture_id IS NULL THEN ${revision} IS NULL
      ELSE EXISTS (SELECT 1 FROM learning_lectures l WHERE l.id = s.lecture_id AND l.learning_id = ?3 AND ${visibleLecture()}
        AND l.published_revision = ${revision}) END)
    AND (SELECT published_revision FROM learning_guides WHERE learning_id = ?3) IS ${guideRevision}`
  const cited = `CASE WHEN s.lecture_id IS NULL THEN (SELECT publication FROM learnings WHERE id = ?3)
    ELSE (SELECT publication FROM learning_lectures WHERE id = s.lecture_id) END`
  return `${teaching} AND ${evidenceReadable(evidence, cited, '?3')}`
}

type TurnRow = Omit<StoredSessionTurn, 'reply' | 'objects' | 'evidence' | 'sources' | 'readable'> &
  { reply: string; objects: string; evidence: string; sources: string; readable: number }

const turnFields = `t.turn_index AS 'index', t.question, t.reply, t.objects, t.evidence, t.sources, t.teaching_revision AS revision,
  t.guide_revision AS guideRevision, t.request_digest AS requestDigest,
  ${turnAccess('t.teaching_revision', 't.guide_revision', 't.evidence')} AS readable`

function decodeTurn(row: TurnRow): StoredSessionTurn {
  return {
    ...row, reply: JSON.parse(row.reply), objects: JSON.parse(row.objects),
    evidence: JSON.parse(row.evidence), sources: JSON.parse(row.sources), readable: row.readable === 1,
  }
}

/** A learner's study chats in one learning, ?3. */
export class LearningSessionRepository extends AccountRepository {
  constructor(c: RequestContext, readonly learningId: string) {
    super(c)
  }

  private scoped = async () => [...await this.args(), this.learningId] as const

  private readonly scope = `s.user_id = ?1 AND s.learning_id = ?3 AND ${learningOpen('learning.read')}`

  /** Sessions in the learning, newest first; `anchor` narrows them to one lecture or board. */
  async list(anchor: string | null, cursor: KeysetCursor | null) {
    const { results } = await this.db.prepare(`SELECT ${summaryFields}
      FROM learning_sessions s WHERE ${this.scope} AND (?4 IS NULL OR s.lecture_id = ?4 OR s.board_id = ?4)
      AND (?5 IS NULL OR (s.updated_at, s.id) < (?5, ?6))
      ORDER BY s.updated_at DESC, s.id DESC LIMIT ?7`)
      .bind(...await this.scoped(), anchor, cursor?.time ?? null, cursor?.id ?? null, learningSessionLimits.listPage + 1)
      .all<LearningSessionSummary>()
    return results
  }

  async canReadLearning() {
    return !!await this.db.prepare(`SELECT 1 WHERE ${learningOpen('learning.read')}`).bind(...await this.scoped()).first()
  }

  async find(id: string) {
    return this.db.prepare(`SELECT ${summaryFields} FROM learning_sessions s WHERE ${this.scope} AND s.id = ?4`)
      .bind(...await this.scoped(), id).first<LearningSessionSummary>()
  }

  private async firstSession(id: string, input: LearningSessionInput, title: string, turn: Omit<StoredSessionTurn, 'readable'>) {
    return this.db.prepare(`INSERT INTO learning_sessions
      (user_id, learning_id, id, goal, lecture_id, board_id, title, updated_at)
      SELECT ?1, ?3, ?4, ?5, s.lecture_id, s.board_id, ?8, ?9
      FROM (SELECT ?6 AS lecture_id, ?7 AS board_id) s WHERE ${learningOpen('ai.learning_explain')}
      AND (s.lecture_id IS NULL OR ${lectureInLearning('s.lecture_id')})
      AND (s.board_id IS NULL OR EXISTS (SELECT 1 FROM learning_boards b WHERE b.id = s.board_id AND b.user_id = ?1 AND b.learning_id = ?3))
      AND ${turnAccess('?10', '?11', '?12')}
      AND (SELECT COUNT(*) FROM learning_sessions WHERE user_id = ?1) < ?13
      ON CONFLICT(id) DO NOTHING`)
      .bind(...await this.scoped(), id, input.goal, input.lectureId ?? null, input.boardId ?? null, title, Date.now(),
        turn.revision, turn.guideRevision, JSON.stringify(turn.evidence), learningSessionLimits.sessions)
  }

  /** Whether the account already keeps as many sessions as it may, across all its learnings. */
  async atSessionLimit() {
    const count = await this.db.prepare(`SELECT COUNT(*) AS count FROM learning_sessions WHERE user_id = ?1 AND ${liveAccount('?1', '1', '?2')}`)
      .bind(...await this.args()).first<number>('count')
    return count! >= learningSessionLimits.sessions
  }

  async history(id: string, before: number, count: number) {
    const { results } = await this.db.prepare(`SELECT ${turnFields}
      FROM learning_sessions s JOIN learning_session_turns t ON t.session_id = s.id
      WHERE ${this.scope} AND s.id = ?4 AND t.turn_index < ?5
      ORDER BY t.turn_index DESC LIMIT ?6`).bind(...await this.scoped(), id, before, count).all<TurnRow>()
    return results.map(decodeTurn)
  }

  async submission(id: string, submissionId: string) {
    const row = await this.db.prepare(`SELECT ${turnFields}
      FROM learning_sessions s JOIN learning_session_turns t ON t.session_id = s.id
      WHERE ${this.scope} AND s.id = ?4 AND t.submission_id = ?5`).bind(...await this.scoped(), id, submissionId).first<TurnRow>()
    return row ? decodeTurn(row) : null
  }

  async record(id: string, previous: number, submissionId: string, turn: Omit<StoredSessionTurn, 'readable'>,
    start?: { details: LearningSessionInput; title: string }) {
    const existing = `FROM learning_sessions s
      WHERE s.id = ?4 AND ${this.scope} AND ${liveAccount('?1', learningAccess('ai.learning_explain'), '?2')}
      AND ?5 = (SELECT MAX(turn_index) FROM learning_session_turns WHERE session_id = s.id)
      AND ${turnAccess('?13', '?14', '?10')}
      ON CONFLICT DO NOTHING`
    const insert = this.db.prepare(`INSERT INTO learning_session_turns
      (session_id, turn_index, submission_id, request_digest, question, reply, evidence, objects, sources, teaching_revision, guide_revision)
      SELECT ?4, ?5 + 1, ?6, ?7, ?8, ${consentedSteers('?1', '?9')}, ?10, ?11, ?12, ?13, ?14
      ${start ? 'WHERE changes() = 1' : existing}`)
      .bind(...await this.scoped(), id, previous, submissionId, turn.requestDigest, turn.question, JSON.stringify(turn.reply), JSON.stringify(turn.evidence),
        JSON.stringify(turn.objects), JSON.stringify(turn.sources), turn.revision, turn.guideRevision)
    const keepOutput = this.db.prepare('UPDATE tutor_canvas_outputs SET expires_at = NULL WHERE id = ? AND user_id = ? AND changes() = 1')
      .bind(turn.reply?.canvasOutputId ?? null, this.actor)
    if (start) {
      // The session insert checks the live state. A rejected insert skips the turn; a failed turn rolls back the batch.
      const [, result] = await this.db.batch([await this.firstSession(id, start.details, start.title, turn), insert, keepOutput])
      return result.meta.changes === 1
    }
    const update = this.db.prepare('UPDATE learning_sessions SET updated_at = MAX(updated_at, ?) WHERE id = ? AND changes() = 1')
      .bind(Date.now(), id)
    const [result] = await this.db.batch([insert, update, keepOutput])
    return result.meta.changes === 1
  }

  /** Deletes one of the learner's sessions, even when its learning is no longer readable; only the signed-in owner can. */
  async remove(id: string) {
    const args = [...await this.scoped(), id] as const
    const owned = `s.user_id = ?1 AND s.learning_id = ?3 AND s.id = ?4 AND ${liveAccount('?1', '1', '?2')}`
    const outputs = this.db.prepare(`DELETE FROM tutor_canvas_outputs
      WHERE user_id = ?1 AND note_items IS NULL AND drawing_items IS NULL AND id IN (
        SELECT json_extract(t.reply, '$.canvasOutputId') FROM learning_sessions s
        JOIN learning_session_turns t ON t.session_id = s.id WHERE ${owned}
      )`).bind(...args)
    const session = this.db.prepare(`DELETE FROM learning_sessions AS s WHERE ${owned} RETURNING id`).bind(...args)
    const [, result] = await this.db.batch([outputs, session])
    return result.results.length === 1
  }
}
