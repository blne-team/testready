import type { AttemptPage, AttemptSummary, CatalogVersion, PracticeExportPage, SavedAttempt, SavedQuestion } from '../../../packages/shared/src/saas'
import type { QuestionType } from '../../../packages/shared/src/types'
import { releaseColumns } from '../catalog/repository'
import { digest } from '../platform/digest'
import { learningAccess, liveAccount, collectionAccess } from '../platform/access-sql'

type SummaryRow = Omit<AttemptSummary, 'set' | 'canOpen'> & AttemptSummary['set'] & { revision: number; canOpen: number }
type QuestionRow = {
  position: number; id: string; type: QuestionType; stem: string; options: string; selected: string | null
  correct: number | null; answer: string | null; analysis: string | null; aiFeedback: string | null
}
export type AttemptChange = {
  position: number
  status: SavedAttempt['status']
  answer?: { questionId: string; selected: string; correct: boolean; aiFeedback?: string }
}

const summaryColumns = `
  a.id, a.status, a.position, a.revision, a.updated_at AS updatedAt, ${releaseColumns},
    (${collectionAccess('a.user_id')} AND ${liveAccount('a.user_id', learningAccess('practice.read'))}) AS canOpen,
    (SELECT COUNT(*) FROM practice_answers p WHERE (p.user_id, p.attempt_id) = (a.user_id, a.id)) AS answered,
    (SELECT COUNT(*) FROM practice_answers p WHERE (p.user_id, p.attempt_id) = (a.user_id, a.id) AND p.correct = 1) AS correct
`
const attemptsFrom = 'FROM practice_attempts a JOIN catalog_releases r ON r.id = a.release_id JOIN collections c ON c.id = r.collection_id'
type Cursor = { updatedAt: number; id: string }
const pageSize = 20

export const practiceTutorAccess = (user: string, attempt: string, question: string, session: string) => `EXISTS (
  SELECT 1 FROM practice_answers p JOIN catalog_releases r ON r.id = p.release_id
  JOIN collections c ON c.id = r.collection_id
  WHERE (p.user_id, p.attempt_id, p.question_id) = (${user}, ${attempt}, ${question}) AND ${collectionAccess('p.user_id')}
    AND ${liveAccount('p.user_id', learningAccess('ai.practice_explain'), session)})`

function nextCursor<T extends { id: string; updatedAt: number }>(rows: T[]) {
  const last = rows[pageSize - 1]
  return rows.length > pageSize && last ? `${last.updatedAt}:${last.id}` : null
}

function summary(row: SummaryRow): AttemptSummary {
  const { id, status, position, answered, correct, updatedAt, slug, version, locale, title, questionCount } = row
  return { id, status, position, answered, correct, updatedAt, canOpen: row.canOpen === 1,
    set: { slug, version, locale, title, questionCount } }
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

export class PracticeRepository {
  private readonly sessionDigest: Promise<string>

  constructor(private readonly db: D1Database, private readonly userId: string, sessionToken: string) {
    this.sessionDigest = digest(sessionToken)
  }

  async list(cursor: Cursor | null): Promise<AttemptPage> {
    const session = await this.sessionDigest
    const { results } = await this.page(cursor, `SELECT ${summaryColumns} ${attemptsFrom}`, session, [session]).all<SummaryRow>()
    return { accountId: this.userId, attempts: results.slice(0, pageSize).map(summary), nextCursor: nextCursor(results) }
  }

  async export(cursor: Cursor | null): Promise<PracticeExportPage> {
    const session = await this.sessionDigest
    const { results } = await this.page(cursor, `
      SELECT a.id, a.status, a.position, a.revision, a.updated_at AS updatedAt, ${releaseColumns},
        (SELECT json_group_array(json_object('questionId', p.question_id, 'selected', p.selected, 'correct', p.correct))
         FROM practice_answers p WHERE (p.user_id, p.attempt_id) = (a.user_id, a.id)) AS answers
      ${attemptsFrom}
    `, session).all<Omit<PracticeExportPage['attempts'][number], 'answers'> & { answers: string }>()
    return {
      accountId: this.userId,
      attempts: results.slice(0, pageSize).map(row => ({ ...row, answers: JSON.parse(row.answers) })),
      nextCursor: nextCursor(results),
    }
  }

  private page(cursor: Cursor | null, query: string, session: string, projectionBindings: string[] = []) {
    const bounds = cursor ? 'AND (a.updated_at, a.id) < (?, ?)' : ''
    const position = cursor ? [cursor.updatedAt, cursor.id] : []
    return this.db.prepare(`${query} WHERE a.user_id = ? AND ${liveAccount('a.user_id')} ${bounds}
      ORDER BY a.updated_at DESC, a.id DESC LIMIT ?`)
      .bind(...projectionBindings, this.userId, session, ...position, pageSize + 1)
  }

  async load(id: string, includeReview = false): Promise<SavedAttempt | null> {
    const session = await this.sessionDigest
    const canRead = `${collectionAccess('a.user_id')} AND ${liveAccount('a.user_id', learningAccess('practice.read'))}`
    const reviewScope = includeReview ? "OR (a.status = 'completed' AND p.question_id IS NOT NULL)" : ''
    type DetailRow = SummaryRow & { missedPositions: string }
    const [attempt, questions] = await this.db.batch<DetailRow | QuestionRow>([
      this.db.prepare(`
        SELECT ${summaryColumns}, CASE WHEN a.status = 'completed' THEN (
          SELECT json_group_array(q.position ORDER BY q.position)
          FROM practice_answers p JOIN catalog_questions q ON (q.release_id, q.id) = (p.release_id, p.question_id)
          WHERE (p.user_id, p.attempt_id) = (a.user_id, a.id) AND p.correct = 0
        ) ELSE '[]' END AS missedPositions
        ${attemptsFrom} WHERE a.user_id = ? AND a.id = ? AND ${canRead}
      `).bind(session, this.userId, id, session),
      this.db.prepare(`
        SELECT q.position, q.id, q.question_type AS type, q.stem, q.options,
          p.selected, p.correct, p.ai_feedback AS aiFeedback, k.answer, k.analysis
        ${attemptsFrom} JOIN catalog_questions q ON q.release_id = a.release_id
        LEFT JOIN practice_answers p ON (p.user_id, p.attempt_id, p.question_id) = (a.user_id, a.id, q.id)
        LEFT JOIN catalog_answer_keys k ON (k.release_id, k.question_id) = (p.release_id, p.question_id)
        WHERE a.user_id = ? AND a.id = ? AND ${canRead}
          AND ((a.status = 'in_progress' AND q.position = a.position) ${reviewScope})
        ORDER BY q.position
      `).bind(this.userId, id, session),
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
      SELECT q.stem, q.options, k.answer, k.analysis, p.selected, p.correct, r.slug AS bankSlug, r.locale AS bankLocale, r.version AS bankVersion, r.collection_id AS collectionId
      FROM practice_attempts a
      JOIN catalog_releases r ON r.id = a.release_id JOIN collections c ON c.id = r.collection_id
      JOIN practice_answers p ON (p.user_id, p.attempt_id, p.release_id) = (a.user_id, a.id, a.release_id)
      JOIN catalog_questions q ON (q.release_id, q.id) = (p.release_id, p.question_id)
      JOIN catalog_answer_keys k ON (k.release_id, k.question_id) = (p.release_id, p.question_id)
      WHERE a.user_id = ? AND a.id = ? AND p.question_id = ? AND ${collectionAccess('a.user_id')}
        AND ${liveAccount('a.user_id', learningAccess('ai.practice_explain'))}
    `).bind(this.userId, id, questionId, await this.sessionDigest)
      .first<Pick<QuestionRow, 'stem' | 'options' | 'answer' | 'analysis' | 'selected' | 'correct'> & { bankSlug: string; bankLocale: string; bankVersion: number; collectionId: string }>()
    return row && { ...row, options: JSON.parse(row.options) as string[] }
  }

  async start(id: string, version: CatalogVersion) {
    await this.db.prepare(`
      INSERT INTO practice_attempts (user_id, id, release_id, status, position, revision, updated_at)
      SELECT ?, ?, r.id, 'in_progress', 0, 0, ?
      FROM catalog_releases r JOIN collections c ON c.id = r.collection_id
      WHERE (r.slug, r.version, r.locale) = (?, ?, ?) AND c.archived_at IS NULL AND ${collectionAccess()}
        AND ${liveAccount('?', learningAccess('practice.write'))}
        AND r.version = (SELECT MAX(version) FROM catalog_releases WHERE slug = r.slug AND locale = r.locale)
      ON CONFLICT(user_id, id) DO NOTHING
    `).bind(this.userId, id, Date.now(), version.slug, version.version, version.locale, this.userId, this.userId, await this.sessionDigest).run()
  }

  async answerKey(id: string, questionId: string) {
    return this.db.prepare(`
      SELECT k.answer, k.analysis FROM practice_attempts a JOIN catalog_answer_keys k ON k.release_id = a.release_id
      JOIN catalog_releases r ON r.id = a.release_id JOIN collections c ON c.id = r.collection_id
      WHERE a.user_id = ? AND a.id = ? AND k.question_id = ? AND ${collectionAccess('a.user_id')}
        AND ${liveAccount('a.user_id', learningAccess('practice.write'))}
    `).bind(this.userId, id, questionId, await this.sessionDigest).first<{ answer: string; analysis: string }>()
  }

  receipt(id: string, mutationId: string) {
    return this.db.prepare(`
      SELECT action_digest, revision FROM attempt_mutations WHERE user_id = ? AND attempt_id = ? AND mutation_id = ?
    `).bind(this.userId, id, mutationId).first<{ action_digest: string; revision: number }>()
  }

  async commit(id: string, expectedRevision: number, mutationId: string, actionDigest: string, change: AttemptChange) {
    const now = Date.now()
    // A new token for each execution gates all dependent statements on this batch's update.
    const writeToken = crypto.randomUUID()
    const written = 'FROM practice_attempts WHERE user_id = ? AND id = ? AND revision = ? AND write_token = ?'
    const writtenArgs = [this.userId, id, expectedRevision + 1, writeToken]
    const statements = [this.db.prepare(`
      UPDATE practice_attempts AS a SET position = ?, status = ?, revision = revision + 1, write_token = ?, updated_at = ?
      WHERE a.user_id = ? AND a.id = ? AND a.revision = ? AND a.status = 'in_progress'
        AND ${liveAccount('a.user_id', learningAccess('practice.write'))}
        AND EXISTS (SELECT 1 FROM catalog_releases r JOIN collections c ON c.id = r.collection_id
          WHERE r.id = a.release_id AND ${collectionAccess('a.user_id')})
        AND NOT EXISTS (SELECT 1 FROM attempt_mutations m
          WHERE (m.user_id, m.attempt_id, m.mutation_id) = (a.user_id, a.id, ?))
    `).bind(change.position, change.status, writeToken, now, this.userId, id, expectedRevision, await this.sessionDigest, mutationId)]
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
