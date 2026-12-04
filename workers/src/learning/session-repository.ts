import { consentedSteers } from '../tutor/run'
import { getCookie } from 'hono/cookie'
import {
  learningSessionLimits, type LearningSessionInput, type RecentLearningSession, type LearningSessionSources, type LearningSessionSummary, type LearningSessionTurn,
} from '@testready/shared'
import { learningAccess, liveAccount, collectionAccess } from '../platform/access-sql'
import { digest } from '../platform/digest'
import type { RequestContext } from '../platform/http'
import { SESSION_COOKIE } from '../platform/identity'
import { visibleLearningBranch, visibleLearningSpace, visibleLearningSpaces } from '../platform/learning-visibility'
import { referenceJoins, sourceRead } from './repository'
import { ownedLearningSpace, personalTopicReferences } from './personal-scope'
import type { MaterialVersion } from '../tutor/materials'

export type SessionSpaceKind = 'guided' | 'personal'
export const sessionOperations = {
  guided: { read: 'learning.read', send: 'ai.lesson_explain' },
  personal: { read: 'personal.use', send: 'ai.personal_explain' },
} as const

const summaryFields = (column: string) => `s.id AS id, s.${column} AS spaceId, s.title, s.goal,
  s.lesson_id AS lessonId, s.canvas_id AS canvasId, s.updated_at AS updatedAt`
const guidedSpace = 'FROM visible_learning_spaces v JOIN collections c ON c.id = v.collection_id'
const guidedAccess = `${guidedSpace} WHERE v.id = ?3 AND c.archived_at IS NULL AND ${collectionAccess('?1')}`
const teachAccess = "LEFT JOIN learning_lessons l ON l.id = s.lesson_id AND l.space_id = v.id"
const teachingPublication = 'CASE WHEN s.lesson_id IS NULL THEN v.publication ELSE l.publication END'

/**
 * The learner's latest titled sessions across the guided spaces they can read and the personal spaces they own, named by
 * their space and their lesson or board. A session about a lesson that is no longer published is left out.
 */
export async function recentLearningSessions(c: RequestContext): Promise<RecentLearningSession[]> {
  const { results } = await c.env.DB.prepare(`${visibleLearningSpaces}
    SELECT ${summaryFields('guided_space_id')}, 'guided' AS kind, json_extract(v.publication, '$.title') AS spaceTitle,
      json_extract(l.publication, '$.title') AS anchorTitle
    FROM learning_sessions s JOIN visible_learning_spaces v ON v.id = s.guided_space_id JOIN collections c ON c.id = v.collection_id
    LEFT JOIN learning_lessons l ON l.id = s.lesson_id AND l.space_id = v.id AND l.published_revision IS NOT NULL
    WHERE s.user_id = ?1 AND (s.lesson_id IS NULL OR l.id IS NOT NULL) AND c.archived_at IS NULL
      AND ${collectionAccess('?1')} AND ${liveAccount('?1', learningAccess('learning.read'), '?2')}
    UNION ALL
    SELECT ${summaryFields('personal_space_id')}, 'personal', p.title, b.title
    FROM learning_sessions s JOIN personal_learning_spaces p ON p.id = s.personal_space_id
    LEFT JOIN personal_learning_canvases b ON b.id = s.canvas_id
    WHERE s.user_id = ?1 AND ${ownedLearningSpace()}
    ORDER BY updatedAt DESC, id DESC LIMIT ?3`)
    .bind(c.get('actor').id, await digest(getCookie(c, SESSION_COOKIE)!), learningSessionLimits.recent)
    .all<RecentLearningSession>()
  return results
}

export interface StoredSessionTurn extends LearningSessionTurn {
  evidence: MaterialVersion[]
  sources: LearningSessionSources
  revision: number | null
  guideRevision: number | null
  requestDigest: string
}

type TurnRow = Omit<StoredSessionTurn, 'reply' | 'objects' | 'evidence' | 'sources'> &
  { reply: string; objects: string; evidence: string; sources: string }

const turnFields = "t.turn_index AS 'index', t.question, t.reply, t.objects, t.evidence, t.sources, t.teaching_revision AS revision, t.guide_revision AS guideRevision, t.request_digest AS requestDigest"

function decodeTurn(row: TurnRow): StoredSessionTurn {
  return {
    ...row, reply: JSON.parse(row.reply), objects: JSON.parse(row.objects),
    evidence: JSON.parse(row.evidence), sources: JSON.parse(row.sources),
  }
}

export class LearningSessionRepository {
  private readonly db: D1Database
  private readonly actor: string
  private readonly token: Promise<string>
  private readonly column: 'guided_space_id' | 'personal_space_id'
  private readonly summary: string
  /** Defines `visible_learning_spaces` for the queries about this space. */
  private readonly visible: string
  readonly operations: typeof sessionOperations[SessionSpaceKind]

  constructor(c: RequestContext, readonly kind: SessionSpaceKind, readonly spaceId: string) {
    this.db = c.env.DB
    this.actor = c.get('actor').id
    this.token = digest(getCookie(c, SESSION_COOKIE)!)
    this.column = kind === 'guided' ? 'guided_space_id' : 'personal_space_id'
    this.summary = summaryFields(this.column)
    // A guided space is checked by walking up from it; personal sessions cite the notebook's linked topics anywhere in the outline.
    this.visible = kind === 'guided' ? visibleLearningSpace('?3') : visibleLearningSpaces
    this.operations = sessionOperations[kind]
  }

  private args = async () => [this.actor, await this.token, this.spaceId] as const

  private spaceAccess() {
    return this.kind === 'guided'
      ? `EXISTS (SELECT 1 ${guidedAccess}) AND ${liveAccount('?1', learningAccess('learning.read'), '?2')}`
      : `EXISTS (SELECT 1 FROM personal_learning_spaces p WHERE p.id = ?3 AND ${ownedLearningSpace()})`
  }

  private scope() {
    return `s.user_id = ?1 AND s.${this.column} = ?3 AND ${this.spaceAccess()}`
  }

  /**
   * Sessions in the space, newest first; a guided space includes its topics' sessions. `anchor` narrows to one lesson or board.
   */
  async list(anchor: string | null, cursor: { updatedAt: number; id: string } | undefined) {
    const field = this.kind === 'guided' ? 'lesson_id' : 'canvas_id'
    // A course lists its topics' sessions too; every space in a visible branch shares the collection's audience.
    const inSpace = this.kind === 'guided'
      ? `s.user_id = ?1 AND s.guided_space_id IN (SELECT id FROM visible_learning_spaces) AND ${this.spaceAccess()}`
      : this.scope()
    const { results } = await this.db.prepare(`${this.kind === 'guided' ? visibleLearningBranch('?3') : this.visible} SELECT ${this.summary}
      FROM learning_sessions s WHERE ${inSpace} AND (?4 IS NULL OR s.${field} = ?4)
      AND (?5 IS NULL OR (s.updated_at, s.id) < (?5, ?6))
      ORDER BY s.updated_at DESC, s.id DESC LIMIT ?7`)
      .bind(...await this.args(), anchor, cursor?.updatedAt ?? null, cursor?.id ?? null, learningSessionLimits.listPage + 1)
      .all<LearningSessionSummary>()
    return results
  }

  async canReadSpace() {
    return !!await this.db.prepare(`${this.visible} SELECT 1 WHERE ${this.spaceAccess()}`)
      .bind(...await this.args()).first()
  }

  async find(id: string) {
    return this.db.prepare(`${this.visible} SELECT ${this.summary} FROM learning_sessions s WHERE ${this.scope()} AND s.id = ?4`)
      .bind(...await this.args(), id).first<LearningSessionSummary>()
  }

  private async firstSession(id: string, input: LearningSessionInput, title: string, turn: StoredSessionTurn) {
    const anchor = this.kind === 'guided'
      ? 's.canvas_id IS NULL'
      : 's.lesson_id IS NULL AND (s.canvas_id IS NULL OR EXISTS (SELECT 1 FROM personal_learning_canvases WHERE id = s.canvas_id AND space_id = ?3))'
    return this.db.prepare(`${this.visible} INSERT INTO learning_sessions
      (user_id, ${this.column}, id, goal, lesson_id, canvas_id, title, updated_at)
      SELECT ?1, ?3, ?4, ?5, s.lesson_id, s.canvas_id, ?8, ?9
      FROM (SELECT ?6 AS lesson_id, ?7 AS canvas_id) s WHERE ${this.spaceAccess()}
      AND ${liveAccount('?1', learningAccess(this.operations.send), '?2')}
      AND ${anchor} AND ${this.turnAccess('?10', '?11', '?12')}
      AND (SELECT COUNT(*) FROM learning_sessions WHERE user_id = ?1) < ?13
      ON CONFLICT(id) DO NOTHING`)
      .bind(...await this.args(), id, input.goal, input.lessonId ?? null, input.canvasId ?? null, title, Date.now(),
        turn.revision, turn.guideRevision, JSON.stringify(turn.evidence), learningSessionLimits.sessions)
  }

  /** Whether the account already keeps as many sessions as it may, across all its spaces. */
  async atSessionLimit() {
    const count = await this.db.prepare(`SELECT COUNT(*) AS count FROM learning_sessions WHERE user_id = ?1 AND ${liveAccount('?1', '1', '?2')}`)
      .bind(this.actor, await this.token).first<number>('count')
    return (count ?? 0) >= learningSessionLimits.sessions
  }

  async history(id: string, before: number, count: number) {
    const { results } = await this.db.prepare(`${this.visible} SELECT ${turnFields}
      FROM learning_sessions s JOIN learning_session_turns t ON t.session_id = s.id
      WHERE ${this.scope()} AND s.id = ?4 AND t.turn_index < ?5
      ORDER BY t.turn_index DESC LIMIT ?6`).bind(...await this.args(), id, before, count).all<TurnRow>()
    return results.map(decodeTurn)
  }

  async submission(id: string, submissionId: string) {
    const row = await this.db.prepare(`${this.visible} SELECT ${turnFields}
      FROM learning_sessions s JOIN learning_session_turns t ON t.session_id = s.id
      WHERE ${this.scope()} AND s.id = ?4 AND t.submission_id = ?5`).bind(...await this.args(), id, submissionId).first<TurnRow>()
    return row ? decodeTurn(row) : null
  }

  private turnAccess(revision: string, guideRevision: string, evidence: string) {
    const currentTeaching = this.kind === 'guided'
      ? `EXISTS (SELECT 1 FROM visible_learning_spaces v ${teachAccess}
          LEFT JOIN learning_guides g ON g.collection_id = v.collection_id
          WHERE v.id = ?3 AND ${revision} = (CASE WHEN s.lesson_id IS NULL THEN v.published_revision ELSE l.published_revision END)
          AND g.published_revision IS ${guideRevision})`
      : `(${revision} IS NULL AND ${guideRevision} IS NULL)`
    const curated = this.kind === 'guided'
      ? `SELECT 1 FROM visible_learning_spaces v ${teachAccess} ${referenceJoins(teachingPublication)}
          WHERE v.id = ?3 AND ${sourceRead} AND m.id = json_extract(e.value, '$.id')
          AND m.published_revision = json_extract(e.value, '$.revision')
          AND json_extract(section.value, '$.id') = json_extract(e.value, '$.sectionId')`
      : `SELECT 1 FROM (${personalTopicReferences()}) ref
          WHERE ref.materialId = json_extract(e.value, '$.id') AND ref.revision = json_extract(e.value, '$.revision')
          AND ref.sectionId = json_extract(e.value, '$.sectionId')`
    const privateSource = this.kind === 'personal'
      ? `EXISTS (SELECT 1 FROM personal_learning_sources m WHERE m.space_id = ?3
          AND m.id = json_extract(e.value, '$.id') AND m.version = json_extract(e.value, '$.personal'))`
      : '0'
    return `${currentTeaching} AND NOT EXISTS (SELECT 1 FROM json_each(${evidence}) e WHERE NOT
      (CASE WHEN json_extract(e.value, '$.personal') IS NOT NULL THEN ${privateSource} ELSE EXISTS (${curated}) END))`
  }

  async record(id: string, previous: number, submissionId: string, turn: StoredSessionTurn,
    start?: { details: LearningSessionInput; title: string }) {
    const existing = `FROM learning_sessions s
      WHERE s.id = ?4 AND ${this.scope()} AND ${liveAccount('?1', learningAccess(this.operations.send), '?2')}
      AND ?5 = (SELECT MAX(turn_index) FROM learning_session_turns WHERE session_id = s.id)
      AND ${this.turnAccess('?13', '?14', '?10')}
      ON CONFLICT DO NOTHING`
    const insert = this.db.prepare(`${start ? '' : this.visible} INSERT INTO learning_session_turns
      (session_id, turn_index, submission_id, request_digest, question, reply, evidence, objects, sources, teaching_revision, guide_revision)
      SELECT ?4, ?5 + 1, ?6, ?7, ?8, ${consentedSteers('?1', '?9')}, ?10, ?11, ?12, ?13, ?14
      ${start ? 'WHERE changes() = 1' : existing}`)
      .bind(...await this.args(), id, previous, submissionId, turn.requestDigest, turn.question, JSON.stringify(turn.reply), JSON.stringify(turn.evidence),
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

  /** Deletes one of the learner's sessions, even when its space is no longer readable; only the signed-in owner can. */
  async remove(id: string) {
    const args = [...await this.args(), id] as const
    const owned = `s.user_id = ?1 AND s.${this.column} = ?3 AND s.id = ?4 AND ${liveAccount('?1', '1', '?2')}`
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
