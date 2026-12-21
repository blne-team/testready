import { mistakeLimits, newId, pageLimits, type AttemptMode, type AttemptPage, type AttemptReviewPage, type AttemptSlot, type AttemptSummary, type CatalogVersion, type Item, type ItemResponse, type ItemView, type PracticeMode, type SavedAttempt, type SavedQuestion } from '@testready/shared'
import {
  answerKeyFor, attemptOver, attemptProgress, itemKey, itemQuestion, itemQuestionFields, itemQuestionJoin, openMistake, openRowMistake, reviewedAnswer, reviewedAnswers, slotAnswers,
  verdictsShown, type ItemQuestionRow,
} from '../catalog/attempts'
import { checkpointReleaseMatches, latestRelease, practisedRelease } from '../catalog/repository'
import { bytePage, bytePageOf, pageOf } from '../platform/http'
import { AccountRepository, cursorOf, type KeysetCursor } from '../platform/request'
import { contentAccess, learningAccess, liveAccount, previewItem } from '../platform/access-sql'
import { readableLearning, visibleLecture } from '../platform/learning-visibility'
import { learningItems, syllabusOrder } from '../learning/mistakes'

export type SummaryRow = Pick<AttemptSummary, 'id' | 'title' | 'questionCount' | 'status' | 'position' | 'answered' | 'correct' | 'updatedAt'> & {
  mode: Exclude<AttemptMode, 'lesson'>; slug: string | null; version: number | null; learningId: string | null
  examId: string | null; passPercent: number | null; startedAt: number | null; deadlineAt: number | null; finishedAt: number | null
  revision: number; canOpen: number; lecture: string | null; checkpoint: number
}
type SavedQuestionRow = ItemQuestionRow & {
  position: number
  response: string | null
  /** 1 once the verdict shows: in practice once answered, in an exam once it is over. */
  shown: number | null
  correct: number | null; key: string | null; aiFeedback: string | null
  /** The lecture whose lesson asks a lesson's question. */
  questionLecture: string | null
}
export type AttemptChange = {
  position: number
  status: SavedAttempt['status']
  /** An answer to the item at the attempt's position, as graded. */
  answer?: { response: ItemResponse; correct: boolean; aiFeedback?: string }
}

/**
 * What an attempt asks from: the release a practice attempt pins, the learning whose mistakes it practises, or the exam an
 * exam attempt takes; its title, and how many questions it asks, which a lecture checkpoint narrows and an exam draws. An
 * exam is over at its deadline.
 */
const progress = attemptProgress('a')
const attemptSource = `r.slug, r.version, a.learning_id AS learningId,
  COALESCE(r.title, a.exam_title, json_extract(al.publication, '$.title')) AS title, a.exam_id AS examId,
  a.pass_percent AS passPercent, a.started_at AS startedAt, a.deadline_at AS deadlineAt,
  CASE a.status WHEN 'completed' THEN a.updated_at ELSE a.deadline_at END AS finishedAt,
  ${progress.status} AS status, ${progress.questionCount} AS questionCount`
export const summaryColumns = `
  a.id, a.mode, a.checkpoint, a.position, a.revision, a.updated_at AS updatedAt, ${attemptSource},
    ${progress.answered} AS answered, ${progress.correct} AS correct,
    (SELECT json_object('id', l.id, 'learningId', g.id, 'title', json_extract(l.publication, '$.title'))
      FROM learning_lectures l JOIN learnings g ON g.id = l.learning_id JOIN collections lc ON lc.id = g.collection_id
      WHERE l.id = a.lecture_id AND ${visibleLecture('l', 'a.user_id')} AND ${readableLearning('g', 'lc', 'a.user_id')}) AS lecture
`
export const attemptsFrom = `FROM attempts a JOIN collections c ON c.id = a.collection_id LEFT JOIN catalog_releases r ON r.id = a.release_id
  LEFT JOIN learnings al ON al.id = a.learning_id`
/** The practice set of release `release` of collection `c` is reachable for the learner who made attempt `a`. */
const setReach = (release: string) => contentAccess('a.user_id', 'c',
  previewItem('c', 'practice_set', `(SELECT attempted.slug FROM catalog_releases attempted WHERE attempted.id = ${release})`))
/**
 * Attempt `a` in collection `c` is one Practice runs (a lesson's attempt is Learning's), and the learner who made it still
 * reaches what it asks from: the learning whose mistakes it practises, or the collection's audience, or its exam or the
 * practice set of its release as one of the collection's preview items.
 */
const attemptReach = `(a.mode != 'lesson' AND CASE WHEN a.learning_id IS NOT NULL
  THEN EXISTS (SELECT 1 FROM learnings reached WHERE reached.id = a.learning_id AND ${readableLearning('reached', 'c', 'a.user_id')})
  ELSE ${contentAccess('a.user_id', 'c', previewItem('c', 'exam', 'a.exam_id'))} OR ${setReach('a.release_id')} END)`
/**
 * The learner who made attempt `a` in collection `c` still reaches its item `i`: a lesson's question while its lecture is
 * visible to them, and in a learning's mistakes a practice set's question while they reach its set. Other attempts reach
 * their items as they reach the attempt.
 */
const itemReach = `CASE WHEN i.lecture_id IS NOT NULL
    THEN EXISTS (SELECT 1 FROM learning_lectures reached WHERE reached.id = i.lecture_id AND ${visibleLecture('reached', 'a.user_id')})
  WHEN a.learning_id IS NOT NULL THEN ${setReach('i.release_id')} ELSE 1 END`
const readAccess = (token = '?') => `${attemptReach} AND ${liveAccount('a.user_id', learningAccess('practice.read'), token)}`
/**
 * The learner ?1, signed in with session ?2, may start an attempt in live collection `c` at what `previewed` (a SQL
 * condition built from `previewItem`) admits as a preview item: the release `r`'s practice set, or the exam `e`.
 */
export const startAccess = (previewed: string) => `${contentAccess('?1', 'c', previewed)}
  AND ${liveAccount('?1', learningAccess('practice.write'), '?2')}`
/** The learner ?1 may start practising release `r` of collection `c`: a release learners practise, not an exam-only one. */
const releaseStart = `${startAccess(previewItem('c', 'practice_set', 'r.slug'))} AND ${practisedRelease('r')}`
/** The learner ?1's open mistake on question `q` of the release `r`. */
const setMistake = openMistake('?1', { set: 'r.slug', lecture: 'NULL', question: 'q.id' })
const setMistakesOpen = `EXISTS (SELECT 1 FROM catalog_questions q WHERE q.release_id = r.id AND ${setMistake})`
/** The learner ?1, signed in with session ?2, may practise in learning `g` of collection `c`. */
const learningStart = `${readableLearning()} AND ${liveAccount('?1', learningAccess('practice.write'), '?2')}`

function paged<T extends { id: string; updatedAt: number }>(rows: T[], size: number) {
  const { page, last } = pageOf(rows, size)
  return { page, nextCursor: last ? cursorOf(last.updatedAt, last.id) : null }
}

/** An exam passes when its correct answers reach the pass mark of all its questions; unanswered ones count as wrong. */
const examPassed = (correct: number, questionCount: number, passPercent: number) => correct * 100 >= passPercent * questionCount

export function summary(row: SummaryRow, now = Date.now()): AttemptSummary {
  const { id, title, questionCount, status, position, answered, correct, updatedAt } = row
  const fields = { id, title, questionCount, status, position, answered, correct, updatedAt, checkpoint: row.checkpoint === 1,
    canOpen: row.canOpen === 1, lecture: row.lecture ? JSON.parse(row.lecture) as AttemptSummary['lecture'] : null }
  if (row.learningId !== null) return { ...fields, mode: 'mistakes', set: null, learning: { id: row.learningId }, exam: null }
  if (row.mode !== 'exam') return { ...fields, mode: row.mode, set: { slug: row.slug!, version: row.version! }, learning: null, exam: null }
  const over = status === 'completed'
  return { ...fields, mode: 'exam', set: null, learning: null, exam: {
    id: row.examId!, passPercent: row.passPercent!, startedAt: row.startedAt!, deadlineAt: row.deadlineAt!,
    finishedAt: over ? row.finishedAt : null, remainingMs: over ? 0 : Math.max(0, row.deadlineAt! - now),
    passed: over ? examPassed(correct, questionCount, row.passPercent!) : null,
  } }
}

/** An item of an attempt, with its position preserved when its content cannot be shown. */
function savedQuestion(row: SavedQuestionRow): AttemptSlot {
  const { position, response, shown, correct, key, aiFeedback, questionLecture } = row
  const question = itemQuestion(row)
  if (!question) return { state: 'unavailable', position }
  return {
    state: 'available',
    position,
    question,
    lecture: questionLecture === null ? null : JSON.parse(questionLecture) as SavedQuestion['lecture'],
    response: response === null ? null : JSON.parse(response) as ItemResponse,
    feedback: shown ? {
      correct: correct === 1, key: key === null ? null : JSON.parse(key) as Item, ...key !== null && aiFeedback !== null && { aiFeedback },
    } : null,
  }
}

/** A learner's practice attempts, read and changed for the signed-in account in its session. */
export class PracticeRepository extends AccountRepository {

  async list(cursor: KeysetCursor | null): Promise<AttemptPage> {
    const session = await this.session
    const size = pageLimits.practiceAttempts
    const { sql, args } = this.page(cursor, `${summaryColumns}, (${readAccess()}) AS canOpen`, session, size)
    const { results } = await this.db.prepare(sql).bind(session, ...args).all<SummaryRow>()
    const { page, nextCursor } = paged(results, size)
    return { accountId: this.actor, attempts: page.map(row => summary(row)), nextCursor }
  }

  /** A page of the learner's attempts that Practice runs, newest change first. */
  private page(cursor: KeysetCursor | null, columns: string, session: string, size: number) {
    const bounds = cursor ? 'AND (a.updated_at, a.id) < (?, ?)' : ''
    const position = cursor ? [cursor.time, cursor.id] : []
    return {
      sql: `SELECT ${columns} ${attemptsFrom} WHERE a.user_id = ? AND a.mode != 'lesson' AND ${liveAccount('a.user_id')} ${bounds}
        ORDER BY a.updated_at DESC, a.id DESC LIMIT ?`,
      args: [this.actor, session, ...position, size + 1],
    }
  }

  /**
   * An attempt with its current question while in progress. A practice answer shows its verdict at once; an exam shows
   * only the learner's answers until it is over, then every verdict (`review`). A verdict carries the answer key and the
   * tutor's feedback only as `answerKeyFor` allows.
   */
  async load(id: string) {
    return (await this.loadWithStart(id))?.attempt ?? null
  }

  /** Compare a replay against the start digest in the same authorized read. Only the attempt goes to the learner. */
  async loadWithStart(id: string): Promise<{ attempt: SavedAttempt; startDigest: string } | null> {
    const session = await this.session
    const over = attemptOver('a')
    type DetailRow = SummaryRow & { answeredPositions: string; startDigest: string }
    const [attempt, questions] = await this.db.batch<DetailRow | SavedQuestionRow>([
      this.db.prepare(`
        SELECT ${summaryColumns}, 1 AS canOpen, a.start_digest AS startDigest,
          CASE WHEN a.mode = 'exam' THEN (SELECT json_group_array(i.position ORDER BY i.position) FROM attempt_items i
            JOIN ${slotAnswers()} WHERE (i.user_id, i.attempt_id) = (a.user_id, a.id)) ELSE '[]' END AS answeredPositions
        ${attemptsFrom} WHERE a.user_id = ? AND a.id = ? AND ${readAccess()}
      `).bind(this.actor, id, session),
      this.db.prepare(`${this.questionRows('?3')} AND NOT ${over} AND i.position = a.position`).bind(this.actor, id, session),
    ])
    const record = attempt.results[0] as DetailRow | undefined
    if (!record) return null
    const [current] = (questions.results as SavedQuestionRow[]).map(savedQuestion)
    return {
      startDigest: record.startDigest,
      attempt: {
        ...summary(record),
        revision: record.revision,
        answeredPositions: JSON.parse(record.answeredPositions),
        currentQuestion: record.status === 'in_progress' ? current ?? null : null,
      },
    }
  }

  /**
   * A page of finished attempt `id`'s review after position `after` (null for the first page), in order: its answered
   * questions in practice, every question of an exam, each with its verdict, within `pageLimits.reviewQuestions` and
   * `reviewBytes`; null when the learner cannot read the attempt. An attempt not over yet has nothing to review.
   */
  async review(id: string, after: number | null): Promise<AttemptReviewPage | null> {
    const session = await this.session
    const bounds = { count: pageLimits.reviewQuestions, bytes: pageLimits.reviewBytes }
    const reviewed = `${attemptOver('a')} AND (x.position IS NOT NULL OR a.mode = 'exam') AND i.position > ?4`
    const rows = `SELECT r.*, length(CAST(COALESCE(r.item, r.lessonItem, '') || COALESCE(r.key, '') || COALESCE(r.response, '') || COALESCE(r.image, '') || COALESCE(r.aiFeedback, '') AS BLOB)) AS size
      FROM (${this.questionRows('?3')} AND ${reviewed}) r ORDER BY r.position`
    const [attempt, questions] = await this.db.batch([
      this.db.prepare(`SELECT 1 ${attemptsFrom} WHERE a.user_id = ? AND a.id = ? AND ${readAccess()}`).bind(this.actor, id, session),
      this.db.prepare(bytePage(rows, 'position', bounds)).bind(this.actor, id, session, after ?? -1),
    ])
    if (!attempt!.results.length) return null
    const { page, last } = bytePageOf(questions!.results as (SavedQuestionRow & { page_start: number })[], bounds)
    return { questions: page.map(savedQuestion), nextCursor: last ? String(last.position) : null }
  }

  /**
   * SQL reading the items of attempt ?2 of the learner ?1, signed in with session `session`, as `savedQuestion` reads
   * them, in order, for the caller to narrow with more conditions (`AND …`). A verdict shows once `verdictsShown` and the
   * question is answered or the attempt is an exam.
   */
  private questionRows(session: string) {
    const visible = 'reach.visible = 1'
    const shown = `(${visible} AND ${verdictsShown('a')} AND (x.position IS NOT NULL OR a.mode = 'exam'))`
    return `SELECT i.position, ${itemQuestionFields('i', visible)}, CASE WHEN ${visible} THEN x.response END AS response,
        CASE WHEN ${shown} THEN x.correct END AS correct, ${shown} AS shown,
        CASE WHEN ${shown} THEN ${answerKeyFor('a.user_id', session, 'i')} END AS key,
        CASE WHEN ${shown} THEN x.ai_feedback END AS aiFeedback,
        CASE WHEN ${visible} THEN (SELECT json_object('id', ql.id, 'title', json_extract(ql.publication, '$.title'))
          FROM learning_lectures ql WHERE ql.id = i.lecture_id) END AS questionLecture
      ${attemptsFrom} JOIN attempt_items i ON (i.user_id, i.attempt_id) = (a.user_id, a.id)
      LEFT JOIN (SELECT 1 AS visible) reach ON ${itemReach}
      ${itemQuestionJoin('i')} LEFT JOIN ${slotAnswers()}
      WHERE a.user_id = ?1 AND a.id = ?2 AND ${readAccess(session)}`
  }

  /**
   * A practice set question the learner answered in attempt `id`, with its key and their answer, for the Practice Tutor:
   * once its verdict shows, while they may use the Practice Tutor and see the key.
   */
  async reviewedQuestion(id: string, questionId: string) {
    const key = answerKeyFor('a.user_id', '?4', 'i')
    const row = await this.db.prepare(`
      SELECT q.item AS view, ${key} AS key, q.image_description AS imageDescription, x.response, x.correct,
        r.slug AS bankSlug, r.version AS bankVersion, a.lecture_id AS lectureId
      FROM ${reviewedAnswers()} JOIN catalog_releases r ON r.id = i.release_id
      JOIN catalog_questions q ON (q.release_id, q.id) = (i.release_id, i.question_id)
      WHERE ${reviewedAnswer('?1', '?2', '?3')} AND ${liveAccount('a.user_id', learningAccess('ai.practice_explain'), '?4')}
    `).bind(this.actor, id, questionId, await this.session)
      .first<{ view: string; key: string; imageDescription: string | null; response: string; correct: number; bankSlug: string; bankVersion: number; lectureId: string | null }>()
    if (!row) return null
    const { view, key: item, response, correct, ...rest } = row
    return { ...rest, view: JSON.parse(view) as ItemView, key: JSON.parse(item) as Item, response: JSON.parse(response) as ItemResponse, correct: correct === 1 }
  }

  /**
   * Starts an attempt at the latest release of a practice set learners practise (`practisedRelease`). `sequential` asks the whole set in set order, `random`
   * draws `count` questions (all of them when null, as SQLite reads `LIMIT -1`) in random order, and `mistakes` asks, in set order, the learner's open
   * mistakes among them (`openMistake`); with none, nothing starts and the result is `no_mistakes`. `lectureId` records the
   * lecture whose checkpoint started it, which must be a published lecture the learner can read whose checkpoint uses that
   * set; the attempt then asks only the checkpoint's questions, in order, at the release the lecture was published with,
   * whether or not a newer one followed. A replayed start changes nothing.
   */
  async start(id: string, startDigest: string, { slug, version, lectureId, mode, count }: CatalogVersion & { lectureId: string | null; mode: PracticeMode; count: number | null }) {
    const session = await this.session
    const origin = `?6 IS NULL OR EXISTS (SELECT 1 FROM learning_lectures l
      JOIN learnings g ON g.id = l.learning_id JOIN collections lc ON lc.id = g.collection_id
      WHERE l.id = ?6 AND ${visibleLecture()} AND ${readableLearning('g', 'lc')} AND lc.id = r.collection_id
        AND ${checkpointReleaseMatches('l.publication', 'r.slug', 'r.version')}
        AND ${liveAccount('?1', learningAccess('learning.read'), '?2')})`
    const checkpoint = `SELECT value FROM json_each((SELECT publication FROM learning_lectures WHERE id = a.lecture_id), '$.practice.questionIds')`
    const [started] = await this.db.batch([
      this.db.prepare(`
        INSERT INTO attempts (user_id, id, collection_id, release_id, mode, status, position, revision, updated_at, checkpoint, lecture_id, start_digest)
        SELECT ?1, ?3, r.collection_id, r.id, ?8, 'in_progress', 0, 0, ?7, ?6 IS NOT NULL, ?6, ?9
        FROM catalog_releases r JOIN collections c ON c.id = r.collection_id
        WHERE (r.slug, r.version) = (?4, ?5) AND ${releaseStart}
          AND (?6 IS NOT NULL OR ${latestRelease('r')}) AND (${origin})
          AND (?8 != 'mistakes' OR ${setMistakesOpen})
        ON CONFLICT(user_id, id) DO NOTHING
      `).bind(this.actor, session, id, slug, version, lectureId, Date.now(), mode, startDigest),
      this.db.prepare(`
        INSERT INTO attempt_items (user_id, attempt_id, release_id, position, question_id)
        SELECT user_id, attempt_id, release_id, ROW_NUMBER() OVER (ORDER BY sort) - 1, question_id FROM (
          SELECT a.user_id, a.id AS attempt_id, a.release_id, q.id AS question_id,
            CASE a.mode WHEN 'random' THEN random() ELSE q.position END AS sort
          FROM attempts a JOIN catalog_releases r ON r.id = a.release_id
          JOIN catalog_questions q ON q.release_id = a.release_id
          WHERE a.user_id = ?1 AND a.id = ?2 AND a.start_digest = ?4 AND (a.lecture_id IS NULL OR q.id IN (${checkpoint}))
            AND (a.mode != 'mistakes' OR ${setMistake})
            AND NOT EXISTS (SELECT 1 FROM attempt_items WHERE (user_id, attempt_id) = (a.user_id, a.id))
          ORDER BY sort LIMIT ?3)
      `).bind(this.actor, id, count ?? -1, startDigest),
    ])
    return started.meta.changes === 1
  }

  /**
   * Starts attempt `id` practising the learner's open mistakes in learning `learningId` (`learningItems`): at most
   * `mistakeLimits.listed`, in syllabus order, mixing lessons' questions and checkpoint questions. With none, nothing
   * starts and the result is `no_mistakes`. A replayed start changes nothing.
   */
  async startLearningMistakes(id: string, startDigest: string, learningId: string) {
    const args = [...await this.args(), learningId, id] as const
    const [started] = await this.db.batch([
      this.db.prepare(`${learningItems('?3')}
        INSERT INTO attempts (user_id, id, collection_id, learning_id, mode, status, position, revision, updated_at, checkpoint, start_digest)
        SELECT ?1, ?4, c.id, g.id, 'mistakes', 'in_progress', 0, 0, ?5, 0, ?6 FROM learnings g JOIN collections c ON c.id = g.collection_id
        WHERE g.id = ?3 AND ${learningStart} AND EXISTS (SELECT 1 FROM learning_items li WHERE ${openRowMistake})
        ON CONFLICT(user_id, id) DO NOTHING`).bind(...args, Date.now(), startDigest),
      this.db.prepare(`${learningItems('?3')}
        INSERT INTO attempt_items (user_id, attempt_id, position, release_id, lecture_id, lecture_revision, question_id)
        SELECT ?1, ?4, ROW_NUMBER() OVER (ORDER BY sort) - 1, release_id, lecture_id, lecture_revision, question_id FROM (
          SELECT li.release_id, li.lecture_id, li.lecture_revision, li.question_id, ROW_NUMBER() OVER (ORDER BY ${syllabusOrder}) AS sort
          FROM learning_items li
          WHERE ${openRowMistake} AND EXISTS (SELECT 1 FROM attempts a WHERE (a.user_id, a.id, a.learning_id) = (?1, ?4, ?3) AND a.start_digest = ?6)
            AND NOT EXISTS (SELECT 1 FROM attempt_items WHERE (user_id, attempt_id) = (?1, ?4))
          ORDER BY sort LIMIT ?5)`).bind(...args, mistakeLimits.listed, startDigest),
    ])
    return started.meta.changes === 1
  }

  /** Distinguishes an empty mistake list from a release the learner cannot start. */
  async noMistakes({ slug, version }: CatalogVersion) {
    return !!await this.db.prepare(`SELECT 1 FROM catalog_releases r JOIN collections c ON c.id = r.collection_id
      WHERE (r.slug, r.version) = (?3, ?4) AND ${releaseStart} AND ${latestRelease('r')} AND NOT ${setMistakesOpen}`)
      .bind(...await this.args(), slug, version).first()
  }

  /** Distinguishes a learning with no open mistakes from one the learner cannot practise in. */
  async noLearningMistakes(learningId: string) {
    return !!await this.db.prepare(`SELECT 1 FROM learnings g JOIN collections c ON c.id = g.collection_id
      WHERE g.id = ?3 AND ${learningStart}`).bind(...await this.args(), learningId).first()
  }

  /**
   * The item with its key that the grading engine grades an answer to question `questionId` at the position of attempt
   * `id` against, while the learner may still answer it. It is never shown: what a learner sees of a key comes through
   * `answerKeyFor`.
   */
  async gradingKey(id: string, questionId: string) {
    const row = await this.db.prepare(`
      SELECT ${itemKey('i')} AS item FROM attempts a JOIN collections c ON c.id = a.collection_id
      JOIN attempt_items i ON (i.user_id, i.attempt_id, i.position) = (a.user_id, a.id, a.position)
      WHERE a.user_id = ? AND a.id = ? AND i.question_id = ? AND ${attemptReach} AND ${itemReach}
        AND ${liveAccount('a.user_id', learningAccess('practice.write'))}
    `).bind(this.actor, id, questionId, await this.session).first<string | null>('item')
    return row === null ? null : JSON.parse(row) as Item
  }

  receipt(id: string, mutationId: string) {
    return this.db.prepare(`
      SELECT action_digest, revision FROM attempt_mutations WHERE user_id = ? AND attempt_id = ? AND mutation_id = ?
    `).bind(this.actor, id, mutationId).first<{ action_digest: string; revision: number }>()
  }

  async commit(id: string, expectedRevision: number, mutationId: string, actionDigest: string, change: AttemptChange) {
    const now = Date.now()
    // A new token for each execution gates all dependent statements on this batch's update.
    const writeToken = newId()
    const written = 'FROM attempts WHERE user_id = ? AND id = ? AND revision = ? AND write_token = ?'
    const writtenArgs = [this.actor, id, expectedRevision + 1, writeToken]
    const statements = [this.db.prepare(`
      UPDATE attempts AS a SET position = ?, status = ?, revision = revision + 1, write_token = ?, updated_at = ?
      WHERE a.user_id = ? AND a.id = ? AND a.revision = ? AND NOT ${attemptOver('a')}
        AND ${liveAccount('a.user_id', learningAccess('practice.write'))}
        AND EXISTS (SELECT 1 FROM collections c WHERE c.id = a.collection_id AND ${attemptReach}
          ${change.answer ? `AND EXISTS (SELECT 1 FROM attempt_items i
            WHERE (i.user_id, i.attempt_id, i.position) = (a.user_id, a.id, a.position) AND ${itemReach})` : ''})
        AND NOT EXISTS (SELECT 1 FROM attempt_mutations m
          WHERE (m.user_id, m.attempt_id, m.mutation_id) = (a.user_id, a.id, ?))
    `).bind(change.position, change.status, writeToken, now, this.actor, id, expectedRevision, await this.session, mutationId)]
    if (change.answer) {
      // An exam answer replaces the learner's earlier one and becomes their latest submission.
      const { response, correct, aiFeedback } = change.answer
      const gate = 'EXISTS (SELECT 1 FROM attempts WHERE (user_id, id, revision, write_token) = (?1, ?2, ?3, ?4))'
      statements.push(this.db.prepare(`
        DELETE FROM attempt_answers WHERE (user_id, attempt_id, position) = (?1, ?2, ?5) AND ${gate}
      `).bind(...writtenArgs, change.position), this.db.prepare(`
        INSERT INTO attempt_answers (user_id, attempt_id, position, response, correct, ai_feedback, answered_at)
        SELECT i.user_id, i.attempt_id, i.position, ?6, ?7, ?8, ?9 FROM attempt_items i
        WHERE (i.user_id, i.attempt_id, i.position) = (?1, ?2, ?5) AND ${gate}
      `).bind(...writtenArgs, change.position, JSON.stringify(response), Number(correct), aiFeedback ?? null, now))
    }
    statements.push(this.db.prepare(`
      INSERT INTO attempt_mutations (user_id, attempt_id, mutation_id, action_digest, revision, created_at)
      SELECT user_id, id, ?, ?, revision, ? ${written}
    `).bind(mutationId, actionDigest, now, ...writtenArgs))
    const [result] = await this.db.batch(statements)
    return result.meta.changes === 1
  }
}
