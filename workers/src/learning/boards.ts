import { QuestionType, learningLimits, optionLetters, trueFalseAnswers, type CanvasItem, type LearningBoard, type LearningBoardSummary, type LearningCanvas } from '@testready/shared'
import { attemptOver } from '../catalog/repository'
import { contentAccess, learningAccess, liveAccount, previewItem, type ContentReach } from '../platform/access-sql'
import { learningFrom, readableLearning } from '../platform/learning-visibility'
import { cardBoard, type BoardCard } from './card-layout'
import { plainText } from './plain-text'
import { AccountRepository } from '../platform/request'

const boardFields = 'b.id, b.title, b.goal, b.details_revision AS detailsRevision'
const fromBoard = 'FROM learning_boards b JOIN learnings g ON g.id = b.learning_id JOIN collections c ON c.id = g.collection_id'
/**
 * The learner ?1, signed in with session ?2, uses their own board `b` in a learning they can read, holding `grants` (the
 * grants of `learning.boards` by default); the tutor reaches the learning through its collection's audience alone.
 */
export const ownBoard = (b = 'b', grants = learningAccess('learning.boards'), reach: ContentReach = 'preview') =>
  `${b}.user_id = ?1 AND ${readableLearning('g', 'c', '?1', reach)} AND ${liveAccount('?1', grants, '?2')}`
/** Board `b` is board ?3 of learning ?4: a learner reaches a board only through its learning. */
const boardIn = 'b.id = ?3 AND b.learning_id = ?4'
/** Learning `g` in collection `c` is learning ?3, which the learner ?1, signed in with session ?2, can add boards and materials to. */
export const boardsAllowed = `g.id = ?3 AND ${readableLearning()} AND ${liveAccount('?1', learningAccess('learning.boards'), '?2')}`
/** The learning ?3 the learner ?1 can add boards and materials to. */
export const boardLearning = `SELECT g.id ${learningFrom} WHERE ${boardsAllowed}`

/** The learner ?1 keeps fewer boards in learning `g` than they may (?4). */
const belowLimit = '(SELECT COUNT(*) FROM learning_boards WHERE user_id = ?1 AND learning_id = g.id) < ?4'

type MissRow = { type: QuestionType; stem: string; options: string; selected: string; answer: string; analysis: string }

/** Option `letter` with its text, as a choice question shows it. */
const labelled = (letter: string, options: string[]) => `${letter}. ${options[optionLetters.indexOf(letter)]}`

/**
 * An answer as the learner reads it: each chosen option with its text, a true-or-false answer as the question stores it,
 * or a written answer as written. A learner answers true or false with its option letter; the key stores the value.
 */
function answerText(type: QuestionType, value: string, options: string[], from: 'learner' | 'key' = 'learner') {
  switch (type) {
    case QuestionType.SingleChoice:
    case QuestionType.MultiChoice:
      return [...value].map(letter => labelled(letter, options)).join('\n')
    case QuestionType.TrueFalse:
      return from === 'key' ? value : trueFalseAnswers[value as keyof typeof trueFalseAnswers]
    default:
      return value
  }
}

/** A learner's boards inside learnings: their own canvases, titles and goals. */
export class LearningBoardRepository extends AccountRepository {
  /** Creates a board in learning ?3; a replay of the same id changes nothing. */
  async create(learningId: string, id: string, title: string, items: CanvasItem[] = [], attemptId: string | null = null) {
    return this.db.prepare(`INSERT INTO learning_boards (id, user_id, learning_id, title, items, attempt_id)
      SELECT ?5, ?1, g.id, ?6, ?7, ?8 FROM (${boardLearning}) g WHERE ${belowLimit}
      ON CONFLICT DO NOTHING RETURNING ${boardFields.replaceAll('b.', '')}`)
      .bind(...await this.args(), learningId, learningLimits.boards, id, title, JSON.stringify(items), attemptId).first<LearningBoardSummary>()
  }

  /** The id of the learner's Mistake board in the learning made from their attempt `attemptId`, if they made one. */
  async mistakeBoardOf(learningId: string, attemptId: string) {
    return this.db.prepare(`SELECT b.id ${fromBoard} WHERE b.attempt_id = ?3 AND b.learning_id = ?4 AND ${ownBoard()}`)
      .bind(...await this.args(), attemptId, learningId).first<string>('id')
  }

  /** What the tutor is told about one of the learner's boards: its title, and whether it is a Mistake board. */
  async tutorDetails(learningId: string, id: string) {
    const row = await this.db.prepare(`SELECT b.title, b.attempt_id IS NOT NULL AS mistakes ${fromBoard} WHERE ${boardIn} AND ${ownBoard()}`)
      .bind(...await this.args(), id, learningId).first<{ title: string; mistakes: number }>()
    return row && { board: row.title, ...(row.mistakes ? { mistakeBoard: true as const } : {}) }
  }

  /** Whether the learner may add no more boards to the learning. */
  async atLimit(learningId: string) {
    return !!await this.db.prepare(`SELECT 1 ${learningFrom} WHERE ${boardsAllowed} AND NOT ${belowLimit}`)
      .bind(...await this.args(), learningId, learningLimits.boards).first()
  }

  /**
   * The questions the learner missed in their completed checkpoint attempt ?4 from a lecture of learning ?3, as the
   * cards of a Mistake board: the question with its options, the learner's answer, and the reference answer with its
   * analysis, one row per miss. Answers name each chosen option with its text, as the learner saw it.
   */
  async mistakeCards(learningId: string, attemptId: string): Promise<BoardCard[][] | null> {
    const { results } = await this.db.prepare(`SELECT q.question_type AS type, q.stem, q.options, p.selected, k.answer, k.analysis
      FROM practice_attempts a JOIN learning_lectures l ON l.id = a.lecture_id
      JOIN learnings g ON g.id = l.learning_id JOIN collections c ON c.id = g.collection_id
      JOIN practice_answers p ON (p.user_id, p.attempt_id) = (a.user_id, a.id) AND p.correct = 0
      JOIN catalog_questions q ON (q.release_id, q.id) = (p.release_id, p.question_id)
      JOIN catalog_answer_keys k ON (k.release_id, k.question_id) = (p.release_id, p.question_id)
      WHERE a.user_id = ?1 AND a.id = ?4 AND ${attemptOver('a')} AND g.id = ?3 AND EXISTS (${boardLearning})
        AND ${contentAccess('?1', 'c', previewItem('c', 'practice_set', '(SELECT slug FROM catalog_releases WHERE id = a.release_id)'))}
        AND ${liveAccount('?1', learningAccess('practice.read'), '?2')}
      ORDER BY q.position`).bind(...await this.args(), learningId, attemptId).all<MissRow>()
    if (!results.length) return null
    return results.map(miss => {
      const options = JSON.parse(miss.options) as string[]
      return [
        { text: [miss.stem, ...options.map((_, index) => labelled(optionLetters[index]!, options))].join('\n'), color: 'ink', kind: 'rectangle' },
        { text: answerText(miss.type, miss.selected, options), color: 'amber' },
        { text: [answerText(miss.type, miss.answer, options, 'key'), plainText(miss.analysis)].filter(Boolean).join('\n\n'), color: 'mint' },
      ] satisfies BoardCard[]
    })
  }

  /** Creates a Mistake board from the misses of attempt `attemptId`; null when it has none the learner can review. */
  async createMistakeBoard(learningId: string, id: string, attemptId: string, title: string) {
    const cards = await this.mistakeCards(learningId, attemptId)
    return cards ? this.create(learningId, id, title, cardBoard(title, cards), attemptId) : null
  }

  async board(learningId: string, id: string): Promise<{ details: LearningBoard; canvas: LearningCanvas } | null> {
    const row = await this.db.prepare(`SELECT ${boardFields}, g.id AS learningId, json_extract(g.publication, '$.title') AS learningTitle,
      b.revision, b.items ${fromBoard} WHERE ${boardIn} AND ${ownBoard()}`).bind(...await this.args(), id, learningId)
      .first<LearningBoard & { revision: number; items: string }>()
    if (!row) return null
    const { items, revision, ...details } = row
    return { details, canvas: { items: JSON.parse(items) as CanvasItem[], revision } }
  }

  /** Deletes a board and the tutor output kept on it; its chats stay in the learning without an anchor. */
  async remove(learningId: string, id: string) {
    const args = [...await this.args(), id, learningId] as const
    const [, removed] = await this.db.batch([
      this.db.prepare(`DELETE FROM tutor_canvas_outputs WHERE user_id = ?1 AND kind = 'board' AND canvas_id IN (
        SELECT b.id ${fromBoard} WHERE ${boardIn} AND ${ownBoard()})`).bind(...args),
      this.db.prepare(`DELETE FROM learning_boards WHERE id IN (SELECT b.id ${fromBoard} WHERE ${boardIn} AND ${ownBoard()}) RETURNING id`).bind(...args),
    ])
    return removed.results.length === 1
  }

  async saveDetails(learningId: string, id: string, revision: number, title: string, goal: string) {
    return this.db.prepare(`UPDATE learning_boards AS b SET title = ?6, goal = ?7, details_revision = details_revision + 1
      WHERE ${boardIn} AND b.details_revision = ?5 AND EXISTS (SELECT 1 FROM learnings g JOIN collections c ON c.id = g.collection_id
        WHERE g.id = b.learning_id AND ${ownBoard()})
      RETURNING ${boardFields.replaceAll('b.', '')}`)
      .bind(...await this.args(), id, learningId, revision, title, goal).first<LearningBoardSummary>()
  }

  async saveCanvas(learningId: string, id: string, revision: number | null, items: CanvasItem[]): Promise<LearningCanvas | null> {
    const row = await this.db.prepare(`UPDATE learning_boards AS b SET items = ?6, revision = revision + 1
      WHERE ${boardIn} AND b.revision = ?5 AND EXISTS (SELECT 1 FROM learnings g JOIN collections c ON c.id = g.collection_id
        WHERE g.id = b.learning_id AND ${ownBoard()}) RETURNING revision`)
      .bind(...await this.args(), id, learningId, revision, JSON.stringify(items)).first<{ revision: number }>()
    return row ? { ...row, items } : null
  }
}
