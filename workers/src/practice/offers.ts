import { pageLimits, type ItemPage, type LearnerExam, type LearnerSet } from '@testready/shared'
import { collectionOpen } from '../access/sql/conditions'
import { me, ScopedRepository, withMe } from '../access/repository'
import { allowed } from '../access/sql/rule'
import { attemptProgress, openMistakes, setMistakes } from '../catalog/questions/attempts'
import { within, type Within } from '../catalog/courses'
import { examOpens, examQuestions, newestRelease, sectionReleases, setOpens } from '../catalog/questions/releases'
import { pageOf } from '../platform/web/http'
import { sortCursorOf, type SortCursor } from '../platform/web/request'
import { examStanding, type ExamStandingRow } from './exam-standing'

/** The learner may know of `item` in collection `c`. Listed without opening for them, it is locked. */
const discovered = (item: string) => `(${collectionOpen('c.id')} AND ${allowed('content.discover', item)})`
const collection = "json_object('id', c.id, 'title', c.title) AS collection"

const setPractised = setOpens('d.id', 'd.collection_id')
/** By collection, what the learner can practise before what is locked, by title. */
const setOrder = ['c.title COLLATE NOCASE', 'c.id', `NOT ${setPractised}`, 'r.title COLLATE NOCASE', 'd.id']
type SetRow = Omit<LearnerSet, 'collection' | 'requiresAiGrading' | 'running' | 'can' | 'locked'> & {
  collection: string; collectionId: string; collectionTitle: string; judged: number; running: string | null; opens: number; practises: number; accessNote: string
}

const examTaken = examOpens('e')
const examTitle = "json_extract(e.publication, '$.title')"
const examOrder = ['c.title COLLATE NOCASE', 'c.id', `NOT ${examTaken}`, `${examTitle} COLLATE NOCASE`, 'e.id']
type ExamRow = Pick<LearnerExam, 'id' | 'revision' | 'title' | 'minutes' | 'passPercent' | 'questionCount'> & {
  collection: string; collectionId: string; collectionTitle: string; judged: number; opens: number; takes: number; accessNote: string
}
type LatestRow = ExamStandingRow & { id: string; examId: string; updatedAt: number }

/** `order` read after `cursor`, whose values begin at the parameter `first`. */
const after = (order: string[], cursor: SortCursor | null, first: number) => cursor ? `(${order.join(', ')}) > (${order.map((_, index) => `?${first + index}`).join(', ')})` : '1'

/** What a learner can practise and take: the released practice sets and published exams that open for them, and those they may only know of. */
export class PracticeOffers extends ScopedRepository {
  async sets(cursor: SortCursor | null, filter: Within = {}): Promise<ItemPage<LearnerSet>> {
    const read = cursor ?? []
    const only = within(filter, 'c.id', 'r.title', 3 + read.length)
    const { results } = await this.setRows(`${only.sql} AND ${after(setOrder, cursor, 3)} ORDER BY ${setOrder.join(', ')} LIMIT ${pageLimits.practiceSets + 1}`, ...read, ...only.args)
    const { page, last } = pageOf(results, pageLimits.practiceSets)
    return { items: page.map(learnerSet), nextCursor: last ? sortCursorOf(last.collectionTitle, last.collectionId, last.opens ? 0 : 1, last.title, last.id) : null }
  }

  async set(id: string): Promise<LearnerSet | null> {
    const { results: [row] } = await this.setRows('d.id = ?3', id)
    return row ? learnerSet(row) : null
  }

  private setRows(where: string, ...args: unknown[]) {
    return this.prepare(`${withMe}, ${openMistakes}, ${setMistakes}, missed AS (SELECT practice_set_id, COUNT(*) AS questions FROM set_mistakes GROUP BY practice_set_id)
      SELECT d.id, r.title, ${collection}, c.id AS collectionId, c.title AS collectionTitle, c.access_note AS accessNote, r.question_count AS questionCount, r.judged,
        IFNULL(missed.questions, 0) AS mistakeCount, ${setPractised} AS opens, ${allowed('practice.submit', 'd.id')} AS practises,
        (SELECT json_object('id', id, 'answered', answered, 'questionCount', questionCount) FROM (SELECT a.id, ${attemptProgress('a')} FROM attempts a
          WHERE a.organization_id = ?1 AND a.member_id = ${me} AND a.practice_set_id = d.id AND a.kind = 'set' AND a.status = 'in_progress' ORDER BY a.updated_at DESC LIMIT 1)) AS running
      FROM practice_sets d JOIN catalog_releases r ON r.organization_id = ?1 AND r.practice_set_id = d.id AND r.exam_only = 0 AND ${newestRelease('r')}
        JOIN collections c ON c.organization_id = ?1 AND c.id = d.collection_id LEFT JOIN missed ON missed.practice_set_id = d.id
      WHERE d.organization_id = ?1 AND (${setPractised} OR ${discovered('d.id')}) AND ${where}`, ...args).all<SetRow>()
  }

  /** A page of the exams, each with the learner's newest attempt at it. */
  async exams(cursor: SortCursor | null, filter: Within = {}): Promise<ItemPage<LearnerExam>> {
    const read = cursor ?? []
    const only = within(filter, 'c.id', examTitle, 3 + read.length)
    const offered = `FROM collection_exams e JOIN collections c ON c.organization_id = ?1 AND c.id = e.collection_id
      WHERE e.organization_id = ?1 AND e.published_revision IS NOT NULL AND (${examTaken} OR ${discovered('e.id')}) AND ${only.sql} AND ${after(examOrder, cursor, 3)}
      ORDER BY ${examOrder.join(', ')} LIMIT ${pageLimits.exams + 1}`
    const sections = sectionReleases('e.publication', 'e.collection_id')
    const [exams, latest] = await this.db.batch([
      this.prepare(`SELECT e.id, e.published_revision AS revision, ${examTitle} AS title, ${collection}, c.id AS collectionId, c.title AS collectionTitle, c.access_note AS accessNote,
          json_extract(e.publication, '$.minutes') AS minutes, json_extract(e.publication, '$.passPercent') AS passPercent, ${examQuestions('e.publication', 'e.collection_id')} AS questionCount,
          EXISTS (SELECT 1 FROM ${sections} WHERE r.judged = 1) AS judged, ${examTaken} AS opens, ${allowed('practice.submit', 'e.id')} AS takes ${offered}`, ...read, ...only.args),
      this.prepare(`${withMe} SELECT a.id, a.exam_id AS examId, a.pass_percent AS passPercent, a.deadline_at AS deadlineAt, a.updated_at AS updatedAt, ${attemptProgress('a')}
        FROM (SELECT e.id ${offered}) listed JOIN attempts a ON a.organization_id = ?1 AND a.exam_id = listed.id AND a.member_id = ${me}
        WHERE a.id = (SELECT newest.id FROM attempts newest WHERE newest.organization_id = ?1 AND newest.exam_id = listed.id AND newest.member_id = ${me} ORDER BY newest.started_at DESC, newest.id DESC LIMIT 1)`, ...read, ...only.args),
    ])
    const now = Date.now()
    const attempts = new Map((latest!.results as LatestRow[]).map(({ examId, ...row }) => {
      const { passed, remainingMs } = examStanding(row, now)
      return [examId, { id: row.id, status: row.status, questionCount: row.questionCount, correct: row.correct, updatedAt: row.updatedAt, passed, remainingMs }]
    }))
    const { page, last } = pageOf(exams!.results as ExamRow[], pageLimits.exams)
    return {
      items: page.map(({ collection: from, collectionId: _id, collectionTitle: _title, judged, opens, takes, accessNote, ...exam }) => ({
        ...exam, collection: JSON.parse(from), requiresAiGrading: judged === 1, can: { take: takes === 1 }, locked: opens ? null : { note: accessNote }, latestAttempt: attempts.get(exam.id) ?? null,
      })),
      nextCursor: last ? sortCursorOf(last.collectionTitle, last.collectionId, last.opens ? 0 : 1, last.title, last.id) : null,
    }
  }
}

const learnerSet = ({ collection: from, collectionId: _id, collectionTitle: _title, judged, running, opens, practises, accessNote, ...set }: SetRow): LearnerSet => ({
  ...set, collection: JSON.parse(from), requiresAiGrading: judged === 1, running: running === null ? null : JSON.parse(running), can: { practise: practises === 1 }, locked: opens ? null : { note: accessNote },
})
