import { newId, pageLimits, type AttemptPage, type AttemptSummary, type CatalogVersion, type PracticeExportPage, type QuestionType, type SavedAttempt, type SavedQuestion } from '@testready/shared'
import { latestRelease } from '../catalog/repository'
import { pageOf } from '../platform/http'
import { AccountRepository, cursorOf, type KeysetCursor } from '../platform/request'
import { learningAccess, liveAccount, collectionAccess } from '../platform/access-sql'
import { readableLearning, visibleLecture } from '../platform/learning-visibility'

type SummaryRow = Omit<AttemptSummary, 'set' | 'canOpen' | 'lecture'> & AttemptSummary['set'] & { revision: number; canOpen: number; lecture: string | null }
type QuestionRow = {
  position: number; id: string; type: QuestionType; stem: string; options: string; selected: string | null
  correct: number | null; answer: string | null; analysis: string | null; aiFeedback: string | null
}
export type AttemptChange = {
  position: number
  status: SavedAttempt['status']
  answer?: { questionId: string; selected: string; correct: boolean; aiFeedback?: string }
}

/** The release an attempt pins and how many questions the attempt asks, which a lecture checkpoint narrows. */
const attemptRelease = `r.slug, r.version, r.title,
  (SELECT COUNT(*) FROM attempt_questions aq WHERE (aq.user_id, aq.attempt_id) = (a.user_id, a.id)) AS questionCount`
const summaryColumns = `
  a.id, a.status, a.position, a.revision, a.updated_at AS updatedAt, ${attemptRelease},
    (${collectionAccess('a.user_id')} AND ${liveAccount('a.user_id', learningAccess('practice.read'))}) AS canOpen,
    (SELECT COUNT(*) FROM practice_answers p WHERE (p.user_id, p.attempt_id) = (a.user_id, a.id)) AS answered,
    (SELECT COUNT(*) FROM practice_answers p WHERE (p.user_id, p.attempt_id) = (a.user_id, a.id) AND p.correct = 1) AS correct,
    (SELECT json_object('id', l.id, 'learningId', g.id, 'title', json_extract(l.publication, '$.title'))
      FROM learning_lectures l JOIN learnings g ON g.id = l.learning_id JOIN collections lc ON lc.id = g.collection_id
      WHERE l.id = a.lecture_id AND l.published_revision IS NOT NULL AND ${readableLearning('g', 'lc', 'a.user_id')}) AS lecture
`
const attemptsFrom = 'FROM practice_attempts a JOIN catalog_releases r ON r.id = a.release_id JOIN collections c ON c.id = r.collection_id'
const pageSize = pageLimits.practiceAttempts

export const practiceTutorAccess = (user: string, attempt: string, question: string, session: string) => `EXISTS (
  SELECT 1 FROM practice_answers p JOIN catalog_releases r ON r.id = p.release_id
  JOIN collections c ON c.id = r.collection_id
  WHERE (p.user_id, p.attempt_id, p.question_id) = (${user}, ${attempt}, ${question}) AND ${collectionAccess('p.user_id')}
    AND ${liveAccount('p.user_id', learningAccess('ai.practice_explain'), session)})`

function paged<T extends { id: string; updatedAt: number }>(rows: T[]) {
  const { page, last } = pageOf(rows, pageSize)
  return { page, nextCursor: last ? cursorOf(last.updatedAt, last.id) : null }
}

function summary(row: SummaryRow): AttemptSummary {
  const { id, status, position, answered, correct, updatedAt, slug, version, title, questionCount } = row
  return { id, status, position, answered, correct, updatedAt, canOpen: row.canOpen === 1,
    set: { slug, version, title, questionCount }, lecture: row.lecture ? JSON.parse(row.lecture) as AttemptSummary['lecture'] : null }
}

function savedQuestion(row: QuestionRow): SavedQuestion {
  const { position, id, type, stem, options, selected, correct, answer, analysis, aiFeedback } = row
  return {
    position,
    question: { id, type, stem, options: JSON.parse(options) },
    feedback: selected !== null && answer !== null && analysis !== null
      ? { selected, correct: correct === 1, answer, analysis, aiFeedback: aiFeedback ?? undefined }
      : null,
  }
}

/** A learner's practice attempts, read and changed for the signed-in account in its session. */
export class PracticeRepository extends AccountRepository {

  async list(cursor: KeysetCursor | null): Promise<AttemptPage> {
    const session = await this.session
    const { results } = await this.page(cursor, `SELECT ${summaryColumns} ${attemptsFrom}`, session, [session]).all<SummaryRow>()
    const { page, nextCursor } = paged(results)
    return { accountId: this.actor, attempts: page.map(summary), nextCursor }
  }

  async export(cursor: KeysetCursor | null): Promise<PracticeExportPage> {
    const session = await this.session
    const { results } = await this.page(cursor, `
      SELECT a.id, a.status, a.position, a.revision, a.updated_at AS updatedAt, ${attemptRelease},
        (SELECT json_group_array(json_object('questionId', p.question_id, 'selected', p.selected, 'correct', p.correct))
         FROM practice_answers p WHERE (p.user_id, p.attempt_id) = (a.user_id, a.id)) AS answers
      ${attemptsFrom}
    `, session).all<Omit<PracticeExportPage['attempts'][number], 'answers'> & { answers: string }>()
    const { page, nextCursor } = paged(results)
    return { accountId: this.actor, attempts: page.map(row => ({ ...row, answers: JSON.parse(row.answers) })), nextCursor }
  }

  private page(cursor: KeysetCursor | null, query: string, session: string, projectionBindings: string[] = []) {
    const bounds = cursor ? 'AND (a.updated_at, a.id) < (?, ?)' : ''
    const position = cursor ? [cursor.time, cursor.id] : []
    return this.db.prepare(`${query} WHERE a.user_id = ? AND ${liveAccount('a.user_id')} ${bounds}
      ORDER BY a.updated_at DESC, a.id DESC LIMIT ?`)
      .bind(...projectionBindings, this.actor, session, ...position, pageSize + 1)
  }

  async load(id: string, includeReview = false): Promise<SavedAttempt | null> {
    const session = await this.session
    const canRead = `${collectionAccess('a.user_id')} AND ${liveAccount('a.user_id', learningAccess('practice.read'))}`
    const reviewScope = includeReview ? "OR (a.status = 'completed' AND p.question_id IS NOT NULL)" : ''
    type DetailRow = SummaryRow & { missedPositions: string }
    const [attempt, questions] = await this.db.batch<DetailRow | QuestionRow>([
      this.db.prepare(`
        SELECT ${summaryColumns}, CASE WHEN a.status = 'completed' THEN (
          SELECT json_group_array(aq.position ORDER BY aq.position)
          FROM practice_answers p JOIN attempt_questions aq ON (aq.user_id, aq.attempt_id, aq.question_id) = (p.user_id, p.attempt_id, p.question_id)
          WHERE (p.user_id, p.attempt_id) = (a.user_id, a.id) AND p.correct = 0
        ) ELSE '[]' END AS missedPositions
        ${attemptsFrom} WHERE a.user_id = ? AND a.id = ? AND ${canRead}
      `).bind(session, this.actor, id, session),
      this.db.prepare(`
        SELECT aq.position, q.id, q.question_type AS type, q.stem, q.options,
          p.selected, p.correct, p.ai_feedback AS aiFeedback, k.answer, k.analysis
        ${attemptsFrom} JOIN attempt_questions aq ON (aq.user_id, aq.attempt_id) = (a.user_id, a.id)
        JOIN catalog_questions q ON (q.release_id, q.id) = (aq.release_id, aq.question_id)
        LEFT JOIN practice_answers p ON (p.user_id, p.attempt_id, p.question_id) = (a.user_id, a.id, q.id)
        LEFT JOIN catalog_answer_keys k ON (k.release_id, k.question_id) = (p.release_id, p.question_id)
        WHERE a.user_id = ? AND a.id = ? AND ${canRead}
          AND ((a.status = 'in_progress' AND aq.position = a.position) ${reviewScope})
        ORDER BY aq.position
      `).bind(this.actor, id, session),
    ])
    const record = attempt.results[0] as DetailRow | undefined
    if (!record) return null
    const rows = questions.results as QuestionRow[]
    return {
      ...summary(record),
      revision: record.revision,
      missedPositions: JSON.parse(record.missedPositions),
      currentQuestion: record.status === 'in_progress' && rows[0] ? savedQuestion(rows[0]) : null,
      ...(includeReview && record.status === 'completed' ? { reviewQuestions: rows.map(savedQuestion) } : {}),
    }
  }

  async reviewedQuestion(id: string, questionId: string) {
    const row = await this.db.prepare(`
      SELECT q.stem, q.options, k.answer, k.analysis, p.selected, p.correct, r.slug AS bankSlug, r.version AS bankVersion, a.lecture_id AS lectureId
      FROM practice_attempts a
      JOIN catalog_releases r ON r.id = a.release_id JOIN collections c ON c.id = r.collection_id
      JOIN practice_answers p ON (p.user_id, p.attempt_id, p.release_id) = (a.user_id, a.id, a.release_id)
      JOIN catalog_questions q ON (q.release_id, q.id) = (p.release_id, p.question_id)
      JOIN catalog_answer_keys k ON (k.release_id, k.question_id) = (p.release_id, p.question_id)
      WHERE a.user_id = ? AND a.id = ? AND p.question_id = ? AND ${collectionAccess('a.user_id')}
        AND ${liveAccount('a.user_id', learningAccess('ai.practice_explain'))}
    `).bind(this.actor, id, questionId, await this.session)
      .first<Pick<QuestionRow, 'stem' | 'options' | 'answer' | 'analysis' | 'selected' | 'correct'> & { bankSlug: string; bankVersion: number; lectureId: string | null }>()
    return row && { ...row, options: JSON.parse(row.options) as string[] }
  }

  /**
   * Starts an attempt at the latest release of a practice set, with the questions it asks in set order. `lectureId`
   * records the lecture whose checkpoint started it, which must be a published lecture the learner can read whose
   * checkpoint uses that set; the attempt then asks only the checkpoint's questions, at the release the lecture was
   * published with, whether or not a newer one followed. A replayed start changes nothing.
   */
  async start(id: string, version: CatalogVersion, lectureId: string | null) {
    const session = await this.session
    const origin = `?6 IS NULL OR EXISTS (SELECT 1 FROM learning_lectures l
      JOIN learnings g ON g.id = l.learning_id JOIN collections lc ON lc.id = g.collection_id
      WHERE l.id = ?6 AND ${visibleLecture()} AND ${readableLearning('g', 'lc')} AND lc.id = r.collection_id
        AND (json_extract(l.publication, '$.practice.slug'), json_extract(l.publication, '$.practice.version')) = (r.slug, r.version)
        AND ${liveAccount('?1', learningAccess('learning.read'), '?2')})`
    const checkpoint = `SELECT value FROM json_each((SELECT publication FROM learning_lectures WHERE id = a.lecture_id), '$.practice.questionIds')`
    await this.db.batch([
      this.db.prepare(`
        INSERT INTO practice_attempts (user_id, id, release_id, status, position, revision, updated_at, lecture_id)
        SELECT ?1, ?3, r.id, 'in_progress', 0, 0, ?7, ?6
        FROM catalog_releases r JOIN collections c ON c.id = r.collection_id
        WHERE (r.slug, r.version) = (?4, ?5) AND c.archived_at IS NULL AND ${collectionAccess('?1')}
          AND ${liveAccount('?1', learningAccess('practice.write'), '?2')}
          AND (?6 IS NOT NULL OR ${latestRelease('r')}) AND (${origin})
        ON CONFLICT(user_id, id) DO NOTHING
      `).bind(this.actor, session, id, version.slug, version.version, lectureId, Date.now()),
      this.db.prepare(`
        INSERT INTO attempt_questions (user_id, attempt_id, release_id, position, question_id)
        SELECT a.user_id, a.id, a.release_id, ROW_NUMBER() OVER (ORDER BY q.position) - 1, q.id
        FROM practice_attempts a JOIN catalog_questions q ON q.release_id = a.release_id
        WHERE a.user_id = ?1 AND a.id = ?2 AND (a.lecture_id IS NULL OR q.id IN (${checkpoint}))
          AND NOT EXISTS (SELECT 1 FROM attempt_questions WHERE (user_id, attempt_id) = (a.user_id, a.id))
      `).bind(this.actor, id),
    ])
  }

  async answerKey(id: string, questionId: string) {
    return this.db.prepare(`
      SELECT k.answer, k.analysis FROM practice_attempts a JOIN catalog_answer_keys k ON k.release_id = a.release_id
      JOIN catalog_releases r ON r.id = a.release_id JOIN collections c ON c.id = r.collection_id
      WHERE a.user_id = ? AND a.id = ? AND k.question_id = ? AND ${collectionAccess('a.user_id')}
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
      WHERE a.user_id = ? AND a.id = ? AND a.revision = ? AND a.status = 'in_progress'
        AND ${liveAccount('a.user_id', learningAccess('practice.write'))}
        AND EXISTS (SELECT 1 FROM catalog_releases r JOIN collections c ON c.id = r.collection_id
          WHERE r.id = a.release_id AND ${collectionAccess('a.user_id')})
        AND NOT EXISTS (SELECT 1 FROM attempt_mutations m
          WHERE (m.user_id, m.attempt_id, m.mutation_id) = (a.user_id, a.id, ?))
    `).bind(change.position, change.status, writeToken, now, this.actor, id, expectedRevision, await this.session, mutationId)]
    if (change.answer) {
      const { questionId, selected, correct, aiFeedback } = change.answer
      statements.push(this.db.prepare(`
        INSERT INTO practice_answers (user_id, attempt_id, release_id, question_id, selected, correct, ai_feedback)
        SELECT user_id, id, release_id, ?, ?, ?, ? ${written}
      `).bind(questionId, selected, Number(correct), aiFeedback ?? null, ...writtenArgs))
    }
    statements.push(this.db.prepare(`
      INSERT INTO attempt_mutations (user_id, attempt_id, mutation_id, action_digest, revision, created_at)
      SELECT user_id, id, ?, ?, revision, ? ${written}
    `).bind(mutationId, actionDigest, now, ...writtenArgs))
    const [result] = await this.db.batch(statements)
    return result.meta.changes === 1
  }
}
