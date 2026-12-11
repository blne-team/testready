import { newId, pageLimits, practiceSetLimits, type AttemptMode, type AttemptPage, type AttemptSummary, type CatalogVersion, type PracticeExportPage, type PracticeMode, type SavedAttempt, type SavedQuestion } from '@testready/shared'
import { attemptOver, attemptProgress, latestAnswerWrong, latestRelease, questionFields, questionFromRow, reviewableAnswer, verdictsShown, type QuestionRow } from '../catalog/repository'
import { pageOf } from '../platform/http'
import { AccountRepository, cursorOf, type KeysetCursor } from '../platform/request'
import { collectionAccess, contentAccess, learningAccess, liveAccount, previewItem } from '../platform/access-sql'
import { readableLearning, visibleLecture } from '../platform/learning-visibility'

export type SummaryRow = Pick<AttemptSummary, 'id' | 'title' | 'questionCount' | 'status' | 'position' | 'answered' | 'correct' | 'updatedAt'> & {
  mode: AttemptMode; slug: string | null; version: number | null
  examId: string | null; passPercent: number | null; startedAt: number | null; deadlineAt: number | null; finishedAt: number | null
  revision: number; canOpen: number; lecture: string | null; checkpoint: number
}
type SavedQuestionRow = QuestionRow & {
  position: number
  selected: string | null
  correct: number | null; answer: string | null; analysis: string | null; aiFeedback: string | null
}
export type AttemptChange = {
  position: number
  status: SavedAttempt['status']
  answer?: { questionId: string; selected: string; correct: boolean; aiFeedback?: string }
}

/**
 * What an attempt asks from: the release a practice attempt pins or the exam an exam attempt takes, its title, and how
 * many questions it asks, which a lecture checkpoint narrows and an exam draws. An exam is over at its deadline.
 */
const progress = attemptProgress('a')
const attemptSource = `r.slug, r.version, COALESCE(r.title, a.exam_title) AS title, a.exam_id AS examId,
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
export const attemptsFrom = 'FROM practice_attempts a JOIN collections c ON c.id = a.collection_id LEFT JOIN catalog_releases r ON r.id = a.release_id'
/**
 * The learner who made attempt `a` in collection `c` still reaches what it asks from: through the collection's audience,
 * or because its exam, or the practice set of its release, is one of the collection's preview items.
 */
const attemptReach = contentAccess('a.user_id', 'c', `${previewItem('c', 'exam', 'a.exam_id')}
  OR ${previewItem('c', 'practice_set', '(SELECT attempted.slug FROM catalog_releases attempted WHERE attempted.id = a.release_id)')}`)
const readAccess = `${attemptReach} AND ${liveAccount('a.user_id', learningAccess('practice.read'))}`
/**
 * The learner ?1, signed in with session ?2, may start an attempt in live collection `c` at what `previewed` (a SQL
 * condition built from `previewItem`) admits as a preview item: the release `r`'s practice set, or the exam `e`.
 */
export const startAccess = (previewed: string) => `c.archived_at IS NULL AND ${contentAccess('?1', 'c', previewed)}
  AND ${liveAccount('?1', learningAccess('practice.write'), '?2')}`
const releaseStart = startAccess(previewItem('c', 'practice_set', 'r.slug'))
const wrongAnswer = latestAnswerWrong('?1', 'q.id', 'r.slug')
const hasMistakes = `EXISTS (SELECT 1 FROM catalog_questions q WHERE q.release_id = r.id AND ${wrongAnswer})`

export const practiceTutorAccess = (user: string, attempt: string, question: string, session: string) =>
  `${reviewableAnswer(user, attempt, question)} AND ${liveAccount(user, learningAccess('ai.practice_explain'), session)}`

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
  if (row.mode !== 'exam') return { ...fields, mode: row.mode, set: { slug: row.slug!, version: row.version! }, exam: null }
  const over = status === 'completed'
  return { ...fields, mode: 'exam', set: null, exam: {
    id: row.examId!, passPercent: row.passPercent!, startedAt: row.startedAt!, deadlineAt: row.deadlineAt!,
    finishedAt: over ? row.finishedAt : null, remainingMs: over ? 0 : Math.max(0, row.deadlineAt! - now),
    passed: over ? examPassed(correct, questionCount, row.passPercent!) : null,
  } }
}

function savedQuestion(row: SavedQuestionRow): SavedQuestion {
  const { position, selected, correct, answer, analysis, aiFeedback } = row
  return {
    position,
    question: questionFromRow(row),
    selected,
    feedback: answer !== null && analysis !== null
      ? { correct: correct === 1, answer, analysis, aiFeedback: aiFeedback ?? undefined }
      : null,
  }
}

/** A learner's practice attempts, read and changed for the signed-in account in its session. */
export class PracticeRepository extends AccountRepository {

  async list(cursor: KeysetCursor | null): Promise<AttemptPage> {
    const session = await this.session
    const size = pageLimits.practiceAttempts
    const { sql, args } = this.page(cursor, `${summaryColumns}, (${readAccess}) AS canOpen`, session, size)
    const { results } = await this.db.prepare(sql).bind(session, ...args).all<SummaryRow>()
    const { page, nextCursor } = paged(results, size)
    return { accountId: this.actor, attempts: page.map(summary), nextCursor }
  }

  async export(cursor: KeysetCursor | null): Promise<PracticeExportPage> {
    const size = pageLimits.practiceExport
    const { sql, args } = this.page(cursor,
      `a.id, a.mode, a.position, a.revision, a.updated_at AS updatedAt, ${verdictsShown('a')} AS shown, ${attemptSource}`, await this.session, size)
    type Attempt = PracticeExportPage['attempts'][number]
    type Row = Omit<Attempt, 'answers' | 'set'> & Pick<SummaryRow, 'slug' | 'version'> & { shown: number }
      & (Attempt['answers'][number] | { questionId: null; selected: null; correct: null })
    // Individual answers fit D1's row limit even when a full attempt does not. An exam's verdicts wait until it is over.
    const { results } = await this.db.prepare(`
      SELECT a.*, p.question_id AS questionId, p.selected, CASE WHEN a.shown THEN p.correct END AS correct
      FROM (${sql}) a LEFT JOIN practice_answers p ON p.user_id = ? AND p.attempt_id = a.id
      ORDER BY a.updatedAt DESC, a.id DESC, p.question_id
    `).bind(...args, this.actor).all<Row>()
    const attempts = new Map<string, Attempt>()
    for (const { questionId, selected, correct, slug, version, shown: _shown, ...row } of results) {
      let attempt = attempts.get(row.id)
      if (!attempt) {
        attempt = { ...row, set: slug !== null && version !== null ? { slug, version } : null, answers: [] }
        attempts.set(row.id, attempt)
      }
      if (questionId !== null) attempt.answers.push({ questionId, selected, correct })
    }
    const { page, nextCursor } = paged([...attempts.values()], size)
    return { accountId: this.actor, attempts: page, nextCursor }
  }

  private page(cursor: KeysetCursor | null, columns: string, session: string, size: number) {
    const bounds = cursor ? 'AND (a.updated_at, a.id) < (?, ?)' : ''
    const position = cursor ? [cursor.time, cursor.id] : []
    return {
      sql: `SELECT ${columns} ${attemptsFrom} WHERE a.user_id = ? AND ${liveAccount('a.user_id')} ${bounds}
        ORDER BY a.updated_at DESC, a.id DESC LIMIT ?`,
      args: [this.actor, session, ...position, size + 1],
    }
  }

  /**
   * An attempt with its current question while in progress and, with `includeReview` once it is over, its reviewed
   * questions: those answered in practice, every question of an exam. A practice answer shows its verdict at once; an exam
   * shows only the learner's answers until it is over, then every verdict, an unanswered question counting as missed.
   */
  async load(id: string, includeReview = false): Promise<SavedAttempt | null> {
    const session = await this.session
    const over = attemptOver('a')
    const reviewed = "(p.question_id IS NOT NULL OR a.mode = 'exam')"
    const reviewScope = includeReview ? `OR (${over} AND ${reviewed})` : ''
    const positions = (condition: string) => `(SELECT json_group_array(aq.position ORDER BY aq.position) FROM attempt_questions aq
      LEFT JOIN practice_answers p ON (p.user_id, p.attempt_id, p.question_id) = (aq.user_id, aq.attempt_id, aq.question_id)
      WHERE (aq.user_id, aq.attempt_id) = (a.user_id, a.id) AND ${condition})`
    type DetailRow = SummaryRow & { answeredPositions: string; missedPositions: string }
    const [attempt, questions] = await this.db.batch<DetailRow | SavedQuestionRow>([
      this.db.prepare(`
        SELECT ${summaryColumns}, 1 AS canOpen, ${positions('p.question_id IS NOT NULL')} AS answeredPositions,
          CASE WHEN ${over} THEN ${positions(`(p.correct = 0 OR (p.question_id IS NULL AND a.mode = 'exam'))`)} ELSE '[]' END AS missedPositions
        ${attemptsFrom} WHERE a.user_id = ? AND a.id = ? AND ${readAccess}
      `).bind(this.actor, id, session),
      this.db.prepare(`
        SELECT aq.position, ${questionFields}, p.selected, p.correct, p.ai_feedback AS aiFeedback, k.answer, k.analysis
        ${attemptsFrom} JOIN attempt_questions aq ON (aq.user_id, aq.attempt_id) = (a.user_id, a.id)
        JOIN catalog_questions q ON (q.release_id, q.id) = (aq.release_id, aq.question_id)
        LEFT JOIN practice_answers p ON (p.user_id, p.attempt_id, p.question_id) = (a.user_id, a.id, q.id)
        LEFT JOIN catalog_answer_keys k ON (k.release_id, k.question_id) = (aq.release_id, aq.question_id)
          AND ${verdictsShown('a')} AND ${reviewed}
        WHERE a.user_id = ? AND a.id = ? AND ${readAccess}
          AND ((NOT ${over} AND aq.position = a.position) ${reviewScope})
        ORDER BY aq.position
      `).bind(this.actor, id, session),
    ])
    const record = attempt.results[0] as DetailRow | undefined
    if (!record) return null
    const rows = questions.results as SavedQuestionRow[]
    const inProgress = record.status === 'in_progress'
    return {
      ...summary(record),
      revision: record.revision,
      answeredPositions: JSON.parse(record.answeredPositions),
      missedPositions: JSON.parse(record.missedPositions),
      currentQuestion: inProgress && rows[0] ? savedQuestion(rows[0]) : null,
      ...(includeReview && !inProgress ? { reviewQuestions: rows.map(savedQuestion) } : {}),
    }
  }

  async reviewedQuestion(id: string, questionId: string) {
    const row = await this.db.prepare(`
      SELECT q.stem, q.options, q.image_description AS imageDescription, k.answer, k.analysis, p.selected, p.correct, r.slug AS bankSlug, r.version AS bankVersion, a.lecture_id AS lectureId
      FROM practice_attempts a JOIN collections c ON c.id = a.collection_id
      JOIN practice_answers p ON (p.user_id, p.attempt_id) = (a.user_id, a.id)
      JOIN catalog_releases r ON r.id = p.release_id
      JOIN catalog_questions q ON (q.release_id, q.id) = (p.release_id, p.question_id)
      JOIN catalog_answer_keys k ON (k.release_id, k.question_id) = (p.release_id, p.question_id)
      WHERE a.user_id = ? AND a.id = ? AND p.question_id = ? AND ${verdictsShown('a')} AND ${collectionAccess('a.user_id')}
        AND ${liveAccount('a.user_id', learningAccess('ai.practice_explain'))}
    `).bind(this.actor, id, questionId, await this.session)
      .first<Pick<SavedQuestionRow, 'stem' | 'options' | 'answer' | 'analysis' | 'selected' | 'correct'> & {
        imageDescription: string | null; bankSlug: string; bankVersion: number; lectureId: string | null
      }>()
    return row && { ...row, options: JSON.parse(row.options) as string[] }
  }

  /**
   * Starts an attempt at the latest release of a practice set. `sequential` asks the whole set in set order, `random`
   * draws `count` questions (all of them when null) in random order, and `mistakes` asks, in set order, the questions
   * whose latest answer in the set was wrong; with none, nothing starts and the result is `no_mistakes`. `lectureId`
   * records the lecture whose checkpoint started it, which must be a published lecture the learner can read whose
   * checkpoint uses that set; the attempt then asks only the checkpoint's questions, in order, at the release the lecture
   * was published with, whether or not a newer one followed. A replayed start changes nothing.
   */
  async start(id: string, version: CatalogVersion, { lectureId, mode, count }: { lectureId: string | null; mode: PracticeMode; count: number | null }) {
    const session = await this.session
    const origin = `?6 IS NULL OR EXISTS (SELECT 1 FROM learning_lectures l
      JOIN learnings g ON g.id = l.learning_id JOIN collections lc ON lc.id = g.collection_id
      WHERE l.id = ?6 AND ${visibleLecture()} AND ${readableLearning('g', 'lc')} AND lc.id = r.collection_id
        AND (json_extract(l.publication, '$.practice.slug'), json_extract(l.publication, '$.practice.version')) = (r.slug, r.version)
        AND ${liveAccount('?1', learningAccess('learning.read'), '?2')})`
    const checkpoint = `SELECT value FROM json_each((SELECT publication FROM learning_lectures WHERE id = a.lecture_id), '$.practice.questionIds')`
    const [started] = await this.db.batch([
      this.db.prepare(`
        INSERT INTO practice_attempts (user_id, id, collection_id, release_id, mode, status, position, revision, updated_at, checkpoint, lecture_id)
        SELECT ?1, ?3, r.collection_id, r.id, ?8, 'in_progress', 0, 0, ?7, ?6 IS NOT NULL, ?6
        FROM catalog_releases r JOIN collections c ON c.id = r.collection_id
        WHERE (r.slug, r.version) = (?4, ?5) AND ${releaseStart}
          AND (?6 IS NOT NULL OR ${latestRelease('r')}) AND (${origin})
          AND (?8 != 'mistakes' OR ${hasMistakes})
        ON CONFLICT(user_id, id) DO NOTHING
      `).bind(this.actor, session, id, version.slug, version.version, lectureId, Date.now(), mode),
      this.db.prepare(`
        INSERT INTO attempt_questions (user_id, attempt_id, release_id, position, question_id)
        SELECT user_id, attempt_id, release_id, ROW_NUMBER() OVER (ORDER BY sort) - 1, question_id FROM (
          SELECT a.user_id, a.id AS attempt_id, a.release_id, q.id AS question_id,
            CASE a.mode WHEN 'random' THEN random() ELSE q.position END AS sort
          FROM practice_attempts a JOIN catalog_releases r ON r.id = a.release_id
          JOIN catalog_questions q ON q.release_id = a.release_id
          WHERE a.user_id = ?1 AND a.id = ?2 AND (a.lecture_id IS NULL OR q.id IN (${checkpoint}))
            AND (a.mode != 'mistakes' OR ${wrongAnswer})
            AND NOT EXISTS (SELECT 1 FROM attempt_questions WHERE (user_id, attempt_id) = (a.user_id, a.id))
          ORDER BY sort LIMIT ?3)
      `).bind(this.actor, id, count ?? practiceSetLimits.questions),
    ])
    return started.meta.changes === 1
  }

  /** Distinguishes an empty mistake list from a release the learner cannot start. */
  async noMistakes({ slug, version }: CatalogVersion) {
    return !!await this.db.prepare(`SELECT 1 FROM catalog_releases r JOIN collections c ON c.id = r.collection_id
      WHERE (r.slug, r.version) = (?3, ?4) AND ${releaseStart} AND ${latestRelease('r')} AND NOT ${hasMistakes}`)
      .bind(...await this.args(), slug, version).first()
  }

  async answerKey(id: string, questionId: string) {
    return this.db.prepare(`
      SELECT k.answer, k.analysis FROM practice_attempts a JOIN collections c ON c.id = a.collection_id
      JOIN attempt_questions aq ON (aq.user_id, aq.attempt_id) = (a.user_id, a.id)
      JOIN catalog_answer_keys k ON (k.release_id, k.question_id) = (aq.release_id, aq.question_id)
      WHERE a.user_id = ? AND a.id = ? AND aq.question_id = ? AND ${attemptReach}
        AND ${liveAccount('a.user_id', learningAccess('practice.write'))}
    `).bind(this.actor, id, questionId, await this.session).first<{ answer: string; analysis: string }>()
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
    const written = 'FROM practice_attempts WHERE user_id = ? AND id = ? AND revision = ? AND write_token = ?'
    const writtenArgs = [this.actor, id, expectedRevision + 1, writeToken]
    const statements = [this.db.prepare(`
      UPDATE practice_attempts AS a SET position = ?, status = ?, revision = revision + 1, write_token = ?, updated_at = ?
      WHERE a.user_id = ? AND a.id = ? AND a.revision = ? AND NOT ${attemptOver('a')}
        AND ${liveAccount('a.user_id', learningAccess('practice.write'))}
        AND EXISTS (SELECT 1 FROM collections c WHERE c.id = a.collection_id AND ${attemptReach})
        AND NOT EXISTS (SELECT 1 FROM attempt_mutations m
          WHERE (m.user_id, m.attempt_id, m.mutation_id) = (a.user_id, a.id, ?))
    `).bind(change.position, change.status, writeToken, now, this.actor, id, expectedRevision, await this.session, mutationId)]
    if (change.answer) {
      // An exam answer replaces the learner's earlier one and becomes their latest submission.
      const { questionId, selected, correct, aiFeedback } = change.answer
      statements.push(this.db.prepare(`
        DELETE FROM practice_answers WHERE (user_id, attempt_id, question_id) = (?1, ?2, ?5)
          AND EXISTS (SELECT 1 FROM practice_attempts WHERE (user_id, id, revision, write_token) = (?1, ?2, ?3, ?4))
      `).bind(...writtenArgs, questionId), this.db.prepare(`
        INSERT INTO practice_answers (user_id, attempt_id, release_id, question_id, selected, correct, ai_feedback)
        SELECT aq.user_id, aq.attempt_id, aq.release_id, aq.question_id, ?5, ?6, ?7 FROM attempt_questions aq
        WHERE (aq.user_id, aq.attempt_id, aq.question_id) = (?1, ?2, ?8)
          AND EXISTS (SELECT 1 FROM practice_attempts WHERE (user_id, id, revision, write_token) = (?1, ?2, ?3, ?4))
      `).bind(...writtenArgs, selected, Number(correct), aiFeedback ?? null, questionId))
    }
    if (change.status === 'completed') {
      // Finishing a lecture's checkpoint completes the lecture, whatever the score; the learner sees the score beside it.
      statements.push(this.db.prepare(`
        INSERT INTO lecture_progress (user_id, lecture_id, revision, completed)
        SELECT a.user_id, l.id, l.published_revision, 1 FROM practice_attempts a JOIN learning_lectures l ON l.id = a.lecture_id
        WHERE (a.user_id, a.id, a.revision, a.write_token) = (?, ?, ?, ?) AND l.published_revision IS NOT NULL
        ON CONFLICT(user_id, lecture_id) DO UPDATE SET revision = excluded.revision, completed = 1
      `).bind(...writtenArgs))
    }
    statements.push(this.db.prepare(`
      INSERT INTO attempt_mutations (user_id, attempt_id, mutation_id, action_digest, revision, created_at)
      SELECT user_id, id, ?, ?, revision, ? ${written}
    `).bind(mutationId, actionDigest, now, ...writtenArgs))
    const [result] = await this.db.batch(statements)
    return result.meta.changes === 1
  }
}
