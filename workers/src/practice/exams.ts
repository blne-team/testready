import { minuteMs, type LearnerExam } from '@testready/shared'
import { latestRelease } from '../catalog/repository'
import { contentAccess, learningAccess, liveAccount, previewItem } from '../platform/access-sql'
import { AccountRepository } from '../platform/request'
import { attemptsFrom, startAccess, summary, summaryColumns, type SummaryRow } from './repository'

/**
 * The released practice sets an exam's sections draw from: each section `s` of `terms` (an exam's draft or publication)
 * joined to the latest release `r` of its set in collection `collection`. A section whose set has no release there has no
 * row, which is how staff saves and publishing check sections.
 */
export const examSections = (terms: string, collection: string) => `json_each(${terms}, '$.sections') s
  JOIN catalog_releases r ON r.slug = json_extract(s.value, '$.slug') AND r.collection_id = ${collection} AND ${latestRelease('r')}`

/** How many questions an attempt at exam terms `terms` asks: each section's count, or all of its set when it has fewer. */
export const examQuestionCount = (terms: string, collection: string) => `(SELECT COALESCE(SUM(MIN(json_extract(s.value, '$.count'),
  (SELECT COUNT(*) FROM catalog_questions q WHERE q.release_id = r.id))), 0) FROM ${examSections(terms, collection)})`

type ExamRow = Omit<LearnerExam, 'requiresAiGrading' | 'latestAttempt'> & { requiresAiGrading: number }

/** The exam `e` of collection `c` is a preview item. */
const previewedExam = previewItem('c', 'exam', 'e.id')
/**
 * Exam `e` is published in a live collection `c` the learner ?1, signed in with session ?2, may practise in: through its
 * audience, or as a preview item.
 */
const examOpen = `e.published_revision IS NOT NULL AND c.archived_at IS NULL AND ${contentAccess('?1', 'c', previewedExam)}
  AND ${liveAccount('?1', learningAccess('practice.read'), '?2')}`

/** The published exams a learner can take, and their attempts at them, which run on the practice attempt engine. */
export class ExamRepository extends AccountRepository {
  /** Published exams in live collections the learner may open, each with the learner's newest attempt at it. */
  async list(): Promise<LearnerExam[]> {
    const args = await this.args()
    const [exams, attempts] = await this.db.batch([
      this.db.prepare(`
        SELECT e.id, e.published_revision AS revision, json_extract(e.publication, '$.title') AS title, c.title AS collectionTitle,
          json_extract(e.publication, '$.minutes') AS minutes, json_extract(e.publication, '$.passPercent') AS passPercent,
          ${examQuestionCount('e.publication', 'e.collection_id')} AS questionCount,
          EXISTS (SELECT 1 FROM ${examSections('e.publication', 'e.collection_id')}
            JOIN catalog_questions q ON q.release_id = r.id AND q.question_type = 'short_answer') AS requiresAiGrading
        FROM collection_exams e JOIN collections c ON c.id = e.collection_id WHERE ${examOpen}
        ORDER BY c.title COLLATE NOCASE, title COLLATE NOCASE, e.id
      `).bind(...args),
      this.db.prepare(`SELECT ${summaryColumns}, 1 AS canOpen ${attemptsFrom}
        WHERE a.user_id = ?1 AND a.id = (SELECT MAX(latest.id) FROM practice_attempts latest WHERE latest.user_id = a.user_id AND latest.exam_id = a.exam_id)
          AND a.exam_id IN (SELECT e.id FROM collection_exams e JOIN collections c ON c.id = e.collection_id WHERE ${examOpen})`).bind(...args),
    ])
    const now = Date.now()
    const latest = new Map((attempts.results as SummaryRow[]).map(row => [row.examId, summary(row, now)]))
    return (exams.results as ExamRow[]).map(({ requiresAiGrading, ...exam }) => {
      const attempt = latest.get(exam.id)
      return {
        ...exam, requiresAiGrading: requiresAiGrading === 1,
        latestAttempt: attempt?.exam ? {
          id: attempt.id, status: attempt.status, questionCount: attempt.questionCount, correct: attempt.correct, updatedAt: attempt.updatedAt,
          passed: attempt.exam.passed, remainingMs: attempt.exam.remainingMs,
        } : null,
      }
    })
  }

  /**
   * Starts attempt `id` at exam `examId` as published at `revision`, if the learner may practise in its collection: the
   * exam's title, pass mark and deadline are kept with the attempt, and each section draws its count of questions at
   * random from the latest release of its set; the questions are then asked in random order. A replayed start changes
   * nothing. False when nothing started.
   */
  async start(id: string, examId: string, revision: number) {
    const now = Date.now()
    const [started] = await this.db.batch([
      this.db.prepare(`
        INSERT INTO practice_attempts (user_id, id, collection_id, release_id, exam_id, mode, status, position, revision, updated_at,
          checkpoint, lecture_id, exam_title, pass_percent, started_at, deadline_at)
        SELECT ?1, ?3, e.collection_id, NULL, e.id, 'exam', 'in_progress', 0, 0, ?6, 0, NULL,
          json_extract(e.publication, '$.title'), json_extract(e.publication, '$.passPercent'), ?6,
          ?6 + json_extract(e.publication, '$.minutes') * ?7
        FROM collection_exams e JOIN collections c ON c.id = e.collection_id
        WHERE e.id = ?4 AND e.published_revision = ?5 AND ${startAccess(previewedExam)}
        ON CONFLICT(user_id, id) DO NOTHING
      `).bind(...await this.args(), id, examId, revision, now, minuteMs),
      this.db.prepare(`
        WITH pool AS MATERIALIZED (
          SELECT a.user_id, a.id AS attempt_id, r.id AS release_id, q.id AS question_id, s.key AS section,
            json_extract(s.value, '$.count') AS wanted, random() AS draw
          FROM practice_attempts a JOIN collection_exams e ON e.id = a.exam_id
          JOIN ${examSections('e.publication', 'a.collection_id')}
          JOIN catalog_questions q ON q.release_id = r.id
          WHERE a.user_id = ?1 AND a.id = ?2
            AND NOT EXISTS (SELECT 1 FROM attempt_questions WHERE (user_id, attempt_id) = (a.user_id, a.id))
        ), drawn AS (SELECT *, ROW_NUMBER() OVER (PARTITION BY section ORDER BY draw) AS rank FROM pool)
        INSERT INTO attempt_questions (user_id, attempt_id, release_id, position, question_id)
        SELECT user_id, attempt_id, release_id, ROW_NUMBER() OVER (ORDER BY draw) - 1, question_id FROM drawn WHERE rank <= wanted
      `).bind(this.actor, id),
    ])
    return started.meta.changes === 1
  }

}
