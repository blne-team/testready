import { minuteMs, pageLimits, type LearnerExam, type LearnerExamPage } from '@testready/shared'
import { judgedRelease, latestRelease } from '../catalog/repository'
import { contentAccess, learningAccess, liveAccount, paidAccess, previewItem } from '../platform/access-sql'
import { pageOf } from '../platform/http'
import { AccountRepository, afterCursor, sortCursor, sortCursorOf, type SortCursor } from '../platform/request'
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

type ExamRow = Omit<LearnerExam, 'requiresAiGrading' | 'latestAttempt' | 'paid'> & { requiresAiGrading: number; paidNote: string | null }

/** The exam `e` of collection `c` is a preview item. */
const previewedExam = previewItem('c', 'exam', 'e.id')
/**
 * Exam `e` is published in a live collection `c` the learner ?1, signed in with session ?2, may practise in: through its
 * audience, or as a preview item.
 */
const examOpen = `e.published_revision IS NOT NULL AND ${contentAccess('?1', 'c', previewedExam)}
  AND ${liveAccount('?1', learningAccess('practice.read'), '?2')}`
/** Exam `e` is published in live collection `c`, which the learner ?1, signed in with session ?2, sees as paid content. */
const examPaid = `e.published_revision IS NOT NULL AND ${paidAccess('?1', 'c', previewedExam)}
  AND ${liveAccount('?1', learningAccess('practice.read'), '?2')}`
/**
 * The order of the exams on offer: by collection title, then the exams the learner can take before the collection's paid
 * ones, by exam title and id.
 */
const examOrder = ['c.title COLLATE NOCASE', `NOT (${examOpen})`, "json_extract(e.publication, '$.title') COLLATE NOCASE", 'e.id']
/** The `cursor` query value of a page of exams (`sortCursor`). */
export const examCursor = (value: string | undefined) => sortCursor(value, examOrder.length)

/** The published exams a learner can take, and their attempts at them, which run on the practice attempt engine. */
export class ExamRepository extends AccountRepository {
  /**
   * A page of the published exams in live collections the learner may open, or sees as paid content (`paid`), after
   * `cursor`, each with the learner's newest attempt at it.
   */
  async list(cursor: SortCursor | null): Promise<LearnerExamPage> {
    const args = await this.args()
    const after = afterCursor(examOrder, cursor)
    // ?1 and ?2 the learner and session, then the cursor's values: the page of exams, which both statements read.
    const page = `SELECT e.id FROM collection_exams e JOIN collections c ON c.id = e.collection_id WHERE (${examOpen} OR ${examPaid}) AND ${after.sql}
      ORDER BY ${examOrder.join(', ')} LIMIT ${pageLimits.exams + 1}`
    const [exams, attempts] = await this.db.batch([
      this.db.prepare(`
        SELECT e.id, e.published_revision AS revision, json_extract(e.publication, '$.title') AS title, c.title AS collectionTitle,
          json_extract(e.publication, '$.minutes') AS minutes, json_extract(e.publication, '$.passPercent') AS passPercent,
          ${examQuestionCount('e.publication', 'e.collection_id')} AS questionCount,
          EXISTS (SELECT 1 FROM ${examSections('e.publication', 'e.collection_id')} WHERE ${judgedRelease('r')}) AS requiresAiGrading,
          CASE WHEN ${examOpen} THEN NULL ELSE c.paid_note END AS paidNote
        FROM collection_exams e JOIN collections c ON c.id = e.collection_id WHERE e.id IN (${page})
        ORDER BY ${examOrder.join(', ')}
      `).bind(...args, ...after.args),
      this.db.prepare(`SELECT ${summaryColumns}, 1 AS canOpen ${attemptsFrom}
        WHERE a.user_id = ?1 AND a.id = (SELECT MAX(latest.id) FROM attempts latest WHERE latest.user_id = a.user_id AND latest.exam_id = a.exam_id)
          AND a.exam_id IN (${page})`).bind(...args, ...after.args),
    ])
    const now = Date.now()
    const latest = new Map((attempts.results as SummaryRow[]).map(row => [row.examId, summary(row, now)]))
    const { page: listed, last } = pageOf(exams.results as ExamRow[], pageLimits.exams)
    const learnerExams = listed.map(({ requiresAiGrading, paidNote, ...exam }): LearnerExam => {
      const attempt = latest.get(exam.id)
      return {
        ...exam, requiresAiGrading: requiresAiGrading === 1, paid: paidNote === null ? null : { note: paidNote },
        latestAttempt: attempt?.exam ? {
          id: attempt.id, status: attempt.status, questionCount: attempt.questionCount, correct: attempt.correct, updatedAt: attempt.updatedAt,
          passed: attempt.exam.passed, remainingMs: attempt.exam.remainingMs,
        } : null,
      }
    })
    return { exams: learnerExams, nextCursor: last ? sortCursorOf(last.collectionTitle, last.paidNote === null ? 0 : 1, last.title, last.id) : null }
  }

  /**
   * Starts attempt `id` at exam `examId` as published at `revision`, if the learner may practise in its collection: the
   * exam's title, pass mark and deadline are kept with the attempt, and each section draws its count of questions at
   * random from the latest release of its set; the questions are then asked in random order. A replayed start changes
   * nothing; the route then reads the attempt, which answers whether it started.
   */
  async start(id: string, startDigest: string, examId: string, revision: number) {
    const now = Date.now()
    await this.db.batch([
      this.db.prepare(`
        INSERT INTO attempts (user_id, id, collection_id, release_id, exam_id, mode, status, position, revision, updated_at,
          checkpoint, lecture_id, exam_title, pass_percent, started_at, deadline_at, start_digest)
        SELECT ?1, ?3, e.collection_id, NULL, e.id, 'exam', 'in_progress', 0, 0, ?6, 0, NULL,
          json_extract(e.publication, '$.title'), json_extract(e.publication, '$.passPercent'), ?6,
          ?6 + json_extract(e.publication, '$.minutes') * ?7, ?8
        FROM collection_exams e JOIN collections c ON c.id = e.collection_id
        WHERE e.id = ?4 AND e.published_revision = ?5 AND ${startAccess(previewedExam)}
        ON CONFLICT(user_id, id) DO NOTHING
      `).bind(...await this.args(), id, examId, revision, now, minuteMs, startDigest),
      this.db.prepare(`
        WITH pool AS MATERIALIZED (
          SELECT a.user_id, a.id AS attempt_id, r.id AS release_id, q.id AS question_id, s.key AS section,
            json_extract(s.value, '$.count') AS wanted, random() AS draw
          FROM attempts a JOIN collection_exams e ON e.id = a.exam_id
          JOIN ${examSections('e.publication', 'a.collection_id')}
          JOIN catalog_questions q ON q.release_id = r.id
          WHERE a.user_id = ?1 AND a.id = ?2 AND a.start_digest = ?3
            AND NOT EXISTS (SELECT 1 FROM attempt_items WHERE (user_id, attempt_id) = (a.user_id, a.id))
        ), drawn AS (SELECT *, ROW_NUMBER() OVER (PARTITION BY section ORDER BY draw) AS rank FROM pool)
        INSERT INTO attempt_items (user_id, attempt_id, release_id, position, question_id)
        SELECT user_id, attempt_id, release_id, ROW_NUMBER() OVER (ORDER BY draw) - 1, question_id FROM drawn WHERE rank <= wanted
      `).bind(this.actor, id, startDigest),
    ])
  }

}
