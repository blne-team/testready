import { newId, pageLimits, type AttemptKind, type AttemptReviewPage, type AttemptSlot, type AttemptSource, type AttemptSummary, type Item, type ItemPage, type ItemResponse, type PracticeMode, type SavedAttempt, type SavedQuestion } from '@testready/shared'
import { learningOpens, lectureOpens } from '../access/sql/conditions'
import { me, ScopedRepository, withMe } from '../access/repository'
import {
  answeredPositions, attemptItems, attemptOpens, attemptOver, attemptProgress, itemAnswers, itemKey, itemOpens, itemQuestion, itemQuestionFields, itemQuestionJoin, keyShown, kindWhere, mayAnswer,
  metThrough, verdictsShown, wrongPositions, type ItemQuestionRow,
} from '../catalog/questions/attempts'
import { learningPlace, placeOf } from '../catalog/courses'
import type { GradedResponse } from '../catalog/questions/grading'
import { bytePage, bytePageOf, pageOf } from '../platform/web/http'
import { cursorOf, type KeysetCursor } from '../platform/web/request'
import { examStanding } from './exam-standing'

type AskedKind = Exclude<AttemptKind, 'lesson'>
interface SummaryRow {
  id: string; title: string; kind: AskedKind; questionCount: number; status: AttemptSummary['status']; position: number; answered: number; correct: number; updatedAt: number; canOpen: number
  mode: PracticeMode | null; setId: string | null; version: number | null; learning: string | null; lecture: string | null
  examId: string | null; passPercent: number | null; startedAt: number | null; deadlineAt: number | null
  /** 1 once the learner submitted it; an exam is over (`status`) at its deadline too. */
  submitted: number
}
/** The source of an attempt of each kind, from the columns the schema gives that kind. */
const sources: { [Kind in AskedKind]: (row: SummaryRow, now: number) => Extract<AttemptSource, { kind: Kind }> } = {
  set: row => ({ kind: 'set', set: { setId: row.setId!, version: row.version! }, mode: row.mode! }),
  checkpoint: row => ({ kind: 'checkpoint', set: { setId: row.setId!, version: row.version! }, lecture: row.lecture === null ? null : JSON.parse(row.lecture) }),
  mistakes: row => ({ kind: 'mistakes', learning: row.learning === null ? null : placeOf(row.learning) }),
  exam: (row, now) => {
    const terms = { passPercent: row.passPercent!, deadlineAt: row.deadlineAt! }
    // An attempt changes for the last time when it is submitted. One that never was ended at its deadline.
    return { kind: 'exam', exam: { id: row.examId!, startedAt: row.startedAt!, ...terms, finishedAt: row.status !== 'completed' ? null : row.submitted ? row.updatedAt : terms.deadlineAt, ...examStanding({ ...row, ...terms }, now) } }
  },
}
const summary = (row: SummaryRow, now: number): AttemptSummary => ({
  id: row.id, title: row.title, source: sources[row.kind](row, now), questionCount: row.questionCount, status: row.status, position: row.position,
  answered: row.answered, correct: row.correct, updatedAt: row.updatedAt, canOpen: row.canOpen === 1,
})
const summaryColumns = `a.id, a.title, a.kind, a.mode, a.position, a.updated_at AS updatedAt, a.practice_set_id AS setId, a.version, a.exam_id AS examId,
  a.pass_percent AS passPercent, a.started_at AS startedAt, a.deadline_at AS deadlineAt, a.status = 'completed' AS submitted, ${attemptProgress('a')},
  (SELECT json_object('id', l.id, 'title', json_extract(l.publication, '$.title'), 'learning', ${learningPlace('g', 'c')}) FROM learning_lectures l JOIN learnings g ON g.organization_id = ?1 AND g.id = l.learning_id JOIN collections c ON c.organization_id = ?1 AND c.id = g.collection_id
    WHERE l.organization_id = ?1 AND l.id = a.checkpoint_lecture_id AND ${lectureOpens('l', 'g')}) AS lecture,
  (SELECT ${learningPlace('g', 'c')} FROM learnings g JOIN collections c ON c.organization_id = ?1 AND c.id = g.collection_id WHERE g.organization_id = ?1 AND g.id = a.learning_id AND ${learningOpens('g')}) AS learning`

type QuestionRow = ItemQuestionRow & {
  position: number; response: string | null; shown: number; correct: number | null; key: string | null; aiFeedback: string | null
  /** The lecture whose lesson asks a lesson's question. */
  askedBy: string | null
}
/** An item of an attempt; its place stays when what it asks no longer opens. */
function slot(row: QuestionRow): AttemptSlot {
  const question = itemQuestion(row)
  if (!question) return { state: 'unavailable', position: row.position }
  const { key, aiFeedback, askedBy, response } = row
  return {
    state: 'available', position: row.position, question, lecture: askedBy === null ? null : JSON.parse(askedBy) as SavedQuestion['lecture'], response: response === null ? null : JSON.parse(response) as ItemResponse,
    feedback: row.shown ? { correct: row.correct === 1, key: key === null ? null : JSON.parse(key) as Item, ...key !== null && aiFeedback !== null && { aiFeedback } } : null,
  }
}

/** The member's attempt ?3, while its source opens for them. */
const opened = `a.organization_id = ?1 AND a.member_id = ${me} AND a.id = ?3 AND ${attemptOpens}`
/** The items of the member's attempt ?3 as `slot` reads them, for the caller to narrow with `AND …`. */
const slots = (() => {
  const visible = 'reach.visible = 1'
  const shown = `(${visible} AND ${verdictsShown('a')} AND (x.position IS NOT NULL OR ${kindWhere('a', rules => rules.reviews === 'all')}))`
  const keyed = `(${shown} AND ${keyShown('i', metThrough)})`
  return `SELECT i.position, ${itemQuestionFields('i', visible)}, CASE WHEN ${visible} THEN x.response END AS response, ${shown} AS shown, CASE WHEN ${shown} THEN x.correct END AS correct,
      CASE WHEN ${keyed} THEN ${itemKey('i')} END AS key, CASE WHEN ${keyed} THEN x.ai_feedback END AS aiFeedback,
      CASE WHEN ${visible} THEN (SELECT json_object('id', asking.id, 'title', json_extract(asking.publication, '$.title')) FROM learning_lectures asking WHERE asking.organization_id = ?1 AND asking.id = i.lecture_id) END AS askedBy
    FROM attempts a JOIN ${attemptItems()} LEFT JOIN (SELECT 1 AS visible) reach ON ${itemOpens} ${itemQuestionJoin('i')} LEFT JOIN ${itemAnswers()} WHERE ${opened}`
})()

/** An attempt as a command finds it. `item` is the question the learner is at with its key, which is only for grading. */
export interface AttemptState {
  revision: number; position: number; questionCount: number; kind: AskedKind; over: boolean; answered: boolean; mayAnswer: boolean
  questionId: string | null; item: Item | null
  /** What the command's mutation did, when it was applied before. */
  applied: { digest: string; revision: number } | null
}
export interface AttemptChange {
  position: number
  status: AttemptSummary['status']
  /** An answer to the question at the attempt's position. */
  answer?: GradedResponse & { response: ItemResponse }
}
type StateRow = Omit<AttemptState, 'over' | 'answered' | 'mayAnswer' | 'item' | 'applied'> & { over: number; answered: number; mayAnswer: number; item: string | null; applied: string | null }

/** The attempts of the member behind the session that Practice runs. */
export class Attempts extends ScopedRepository {
  /** A page of the member's attempts, last changed first. */
  async list(cursor: KeysetCursor | null): Promise<ItemPage<AttemptSummary>> {
    const { results } = await this.prepare(`${withMe} SELECT ${summaryColumns}, ${attemptOpens} AS canOpen FROM attempts a WHERE a.organization_id = ?1 AND a.member_id = ${me} AND a.kind <> 'lesson'
      ${cursor ? 'AND (a.updated_at, a.id) < (?3, ?4)' : ''} ORDER BY a.updated_at DESC, a.id DESC LIMIT ${pageLimits.practiceAttempts + 1}`, ...cursor ? [cursor.time, cursor.id] : []).all<SummaryRow>()
    const { page, last } = pageOf(results, pageLimits.practiceAttempts)
    const now = Date.now()
    return { items: page.map(row => summary(row, now)), nextCursor: last ? cursorOf(last.updatedAt, last.id) : null }
  }

  /** An attempt with the question it is at, and the digest of the start that made it; null when it does not open. */
  async load(id: string): Promise<{ attempt: SavedAttempt; startDigest: string } | null> {
    type Row = SummaryRow & { revision: number; startDigest: string; answeredPositions: string; wrongPositions: string; answers: number | null }
    const [found, current] = await this.db.batch([
      this.prepare(`${withMe} SELECT ${summaryColumns}, 1 AS canOpen, a.revision, a.start_digest AS startDigest, ${answeredPositions('a')} AS answeredPositions, ${wrongPositions('a')} AS wrongPositions,
        (SELECT ${mayAnswer} FROM attempt_items i WHERE (i.organization_id, i.member_id, i.attempt_id, i.position) = (?1, a.member_id, a.id, a.position)) AS answers FROM attempts a WHERE ${opened}`, id),
      this.prepare(`${withMe} ${slots} AND NOT ${attemptOver('a')} AND i.position = a.position`, id),
    ])
    const row = found!.results[0] as Row | undefined
    if (!row) return null
    const question = current!.results[0] as QuestionRow | undefined
    return {
      startDigest: row.startDigest,
      attempt: { ...summary(row, Date.now()), revision: row.revision, answeredPositions: JSON.parse(row.answeredPositions), wrongPositions: JSON.parse(row.wrongPositions), currentQuestion: question ? slot(question) : null, can: { answer: !!question && row.answers === 1 } },
    }
  }

  /** A page of a finished attempt's review after position `after`; null when the attempt does not open, and empty until it is over. */
  async review(id: string, after: number | null): Promise<AttemptReviewPage | null> {
    const bounds = { count: pageLimits.reviewQuestions, bytes: pageLimits.reviewBytes }
    const rows = `SELECT r.*, length(CAST(IFNULL(r.item, '') || IFNULL(r.lessonItem, '') || IFNULL(r.key, '') || IFNULL(r.response, '') || IFNULL(r.image, '') || IFNULL(r.aiFeedback, '') AS BLOB)) AS size
      FROM (${slots} AND ${attemptOver('a')} AND (x.position IS NOT NULL OR ${kindWhere('a', rules => rules.reviews === 'all')}) AND i.position > ?4) r ORDER BY r.position`
    const [found, questions] = await this.db.batch([
      this.prepare(`${withMe} SELECT 1 FROM attempts a WHERE ${opened}`, id),
      this.prepare(`${withMe} ${bytePage(rows, 'position', bounds)}`, id, after ?? -1),
    ])
    if (!found!.results.length) return null
    const { page, last } = bytePageOf(questions!.results as (QuestionRow & { page_start: number })[], bounds)
    return { items: page.map(slot), nextCursor: last ? String(last.position) : null }
  }

  /** The attempt as a command with mutation `mutation` finds it, in one read; null when it does not open. */
  async state(id: string, mutation: string): Promise<AttemptState | null> {
    const row = await this.prepare(`${withMe} SELECT a.revision, a.position, a.question_count AS questionCount, a.kind, ${attemptOver('a')} AS over,
        i.question_id AS questionId, CASE WHEN ${itemOpens} THEN ${itemKey('i')} END AS item, ${mayAnswer} AS mayAnswer, x.position IS NOT NULL AS answered,
        (SELECT json_object('digest', m.action_digest, 'revision', m.revision) FROM attempt_mutations m WHERE (m.organization_id, m.member_id, m.attempt_id, m.mutation_id) = (?1, a.member_id, a.id, ?4)) AS applied
      FROM attempts a JOIN ${attemptItems()} AND i.position = a.position LEFT JOIN ${itemAnswers()} WHERE ${opened}`, id, mutation).first<StateRow>()
    return row && {
      ...row, over: row.over === 1, answered: row.answered === 1, mayAnswer: row.mayAnswer === 1, item: row.item === null ? null : JSON.parse(row.item) as Item, applied: row.applied === null ? null : JSON.parse(row.applied),
    }
  }

  /**
   * Applies `change` to the attempt at `revision` and keeps the receipt of its mutation, all or nothing: only while the
   * attempt is not over, its source opens, and for an answer the learner may still give it. Whether it did.
   */
  async commit(id: string, revision: number, mutation: string, digest: string, { position, status, answer }: AttemptChange) {
    const now = Date.now()
    const written = `a.organization_id = ?1 AND a.member_id = ${me} AND a.id = ?3 AND a.write_token = ?4`
    // The token is this write's own, so what follows happens only when it changed the attempt.
    const token = newId()
    const answerable = `EXISTS (SELECT 1 FROM attempt_items i WHERE (i.organization_id, i.member_id, i.attempt_id, i.position) = (?1, a.member_id, a.id, a.position) AND ${itemOpens} AND ${mayAnswer})`
    const [changed] = await this.db.batch([
      this.prepare(`${withMe} UPDATE attempts AS a SET position = ?5, status = ?6, revision = revision + 1, write_token = ?4, updated_at = ?7
        WHERE ${opened} AND a.revision = ?8 AND NOT ${attemptOver('a')} ${answer ? `AND ${answerable}` : ''} RETURNING id`, id, token, position, status, now, revision),
      ...answer ? [
        this.prepare(`${withMe} DELETE FROM attempt_answers WHERE (organization_id, member_id, attempt_id, position) = (?1, ${me}, ?3, ?5) AND EXISTS (SELECT 1 FROM attempts a WHERE ${written})`, id, token, position),
        this.prepare(`${withMe} INSERT INTO attempt_answers (organization_id, member_id, attempt_id, position, response, correct, ai_feedback, answered_at)
          SELECT ?1, a.member_id, a.id, ?5, ?6, ?7, ?8, ?9 FROM attempts a WHERE ${written}`, id, token, position, JSON.stringify(answer.response), Number(answer.correct), answer.aiFeedback ?? null, now),
      ] : [],
      this.prepare(`${withMe} INSERT INTO attempt_mutations (organization_id, member_id, attempt_id, mutation_id, action_digest, revision, created_at)
        SELECT ?1, a.member_id, a.id, ?5, ?6, a.revision, ?7 FROM attempts a WHERE ${written}`, id, token, mutation, digest, now),
    ])
    return changed!.results.length === 1
  }
}
