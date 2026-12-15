import { itemText, mistakeLimits, pageLimits, responseText, type ItemResponse, type LearningMistake } from '@testready/shared'
import { answerKeyFor, itemQuestion, itemQuestionFields, itemQuestionJoin, lessonItems, mistakeResponse, openMistakeOf, openMistakes, openRowMistake, type ItemQuestionRow, type OpenMistakeRow } from '../catalog/attempts'
import { learningAccess, liveAccount } from '../platform/access-sql'
import { learningFrom, learningRead, lectureFrom, lectureRead } from '../platform/learning-visibility'
import { bytePage, bytePageOf } from '../platform/http'
import { AccountRepository } from '../platform/request'
import type { BoardCard } from './card-layout'
import { lecturePracticeRelease } from './repository'

/**
 * Defines `learning_items`: the items of the learning `learning` (a SQL expression) that the learner ?1, signed in with
 * session ?2, reaches, as rows of a list's items (`lessonItems`): each published lecture's question stops (with
 * `learning.read`), in the order the lesson asks them, then its checkpoint's questions in set order, at the release the
 * lecture was published with (where the learner may practise that set).
 */
export const learningItems = (learning: string) => `WITH learning_items AS (
  ${lessonItems(`g.id = ${learning}`, 'preview')}
  UNION ALL
  SELECT l.id, 'checkpoint', json_extract(l.publication, '$.title'), r.id, NULL, NULL, q.id, r.slug, q.position,
    json_extract(m.publication, '$.position'), json_extract(l.publication, '$.position')
  ${lectureFrom} JOIN learning_modules m ON m.id = l.published_module_id JOIN catalog_releases r ON ${lecturePracticeRelease}
  JOIN json_each(l.publication, '$.practice.questionIds') checkpoint JOIN catalog_questions q ON (q.release_id, q.id) = (r.id, checkpoint.value)
  WHERE g.id = ${learning} AND ${lectureRead()} AND ${liveAccount('?1', learningAccess('practice.read'), '?2')}
)`

/** A learning's items in syllabus order: each lecture's lesson questions, then its checkpoint's. */
export const syllabusOrder = "li.module_position, li.lecture_position, li.in_lecture, li.source = 'checkpoint', li.item_order, li.question_id"
const boardOrder = 'modulePosition, lecturePosition, lectureId, checkpoint, itemOrder, id'
type BoardCursor = [number, number, string, number, number, string]
type BoardMistakeRow = ItemQuestionRow & {
  modulePosition: number; lecturePosition: number; lectureId: string; checkpoint: number; itemOrder: number
  title: string; response: string; page_start: number
}

/**
 * A learner's mistakes in one learning (design/learning.md §6): the open mistakes (`openMistakes`) of its lectures' question
 * stops and checkpoint questions, one list that the Records page shows, practising mistakes runs as an attempt, and a
 * Mistake board lays out.
 */
export class LearningMistakeRepository extends AccountRepository {
  /**
   * The learner's open mistakes in learning `learningId`, in syllabus order, at most `mistakeLimits.listed`: each as
   * the lecture asks it now, with their latest answer to it and, as `answerKeyFor` allows, its key and the tutor's
   * judgement of a written answer. Null when the learning is out of their reach: the one read joins the learning, so a
   * learning they read without open mistakes answers one empty row.
   */
  async list(learningId: string): Promise<LearningMistake[] | null> {
    const { results } = await this.db.prepare(`${learningItems('?3')}, open_mistakes AS (${openMistakes('learning_items', answerKeyFor('?1', '?2', 'li'))})
      SELECT li.* ${learningFrom} LEFT JOIN open_mistakes li ON TRUE
      WHERE g.id = ?3 AND ${learningRead()} ORDER BY ${syllabusOrder} LIMIT ?4`)
      .bind(...await this.args(), learningId, mistakeLimits.listed).all<OpenMistakeRow>()
    if (!results.length) return null
    return results.flatMap(({ in_lecture: lectureId, ...row }) => {
      if (lectureId === null) return []
      const mistake = openMistakeOf(row)
      if (!mistake) return []
      const { aiFeedback, ...shown } = mistake
      return [{
        lecture: { id: lectureId, title: row.title }, source: row.source as LearningMistake['source'], ...shown,
        ...shown.key !== null && aiFeedback !== null && { aiFeedback },
      }]
    })
  }

  /** One ordered page of board cards. The page brings back only the item and the learner's response. */
  async boardPage(learningId: string, sources: MistakeSourceLabels, after: BoardCursor | null) {
    const bounds = { count: pageLimits.mistakeBoardItems, bytes: pageLimits.mistakeBoardBytes }
    const rows = `SELECT source.*, length(CAST(COALESCE(item, lessonItem, '') || response || title AS BLOB)) AS size
      FROM (SELECT ${itemQuestionFields('li')}, ${mistakeResponse} AS response, li.title,
          li.module_position AS modulePosition, li.lecture_position AS lecturePosition, li.in_lecture AS lectureId,
          li.source = 'checkpoint' AS checkpoint, li.item_order AS itemOrder
        FROM learning_items li ${itemQuestionJoin('li')}
        WHERE ${openRowMistake} AND EXISTS (SELECT 1 ${learningFrom}
          WHERE g.id = ?3 AND ${learningRead()})
          ${after ? `AND (${syllabusOrder}) > (?4, ?5, ?6, ?7, ?8, ?9)` : ''}) source
      ORDER BY ${boardOrder}`
    const { results } = await this.db.prepare(`${learningItems('?3')} ${bytePage(rows, boardOrder, bounds)}`)
      .bind(...await this.args(), learningId, ...(after ?? [])).all<BoardMistakeRow>()
    const { page, last } = bytePageOf(results, bounds)
    return {
      rows: page.flatMap(row => {
        const question = itemQuestion(row)
        return question ? [mistakeCards(row.title, sources[row.checkpoint ? 'checkpoint' : 'lesson'],
          question.item, JSON.parse(row.response) as ItemResponse)] : []
      }),
      next: last ? [last.modulePosition, last.lecturePosition, last.lectureId, last.checkpoint, last.itemOrder, last.id] as BoardCursor : null,
    }
  }
}

/** The label a Mistake board's notes name each source of a mistake with, in the learner's language. */
export type MistakeSourceLabels = Record<LearningMistake['source'], string>

/**
 * The cards of a Mistake board, one row per mistake: the question with its options under where it is from (the label of
 * its source and its lecture, as the Records list names it), and the learner's answer, naming each chosen option with its
 * letter and text as the learner saw it. A board holds no answer key: its items are the learner's, kept as they are and
 * read by the tutor, while a key is shown only where its grant is checked as it is read (the Records list and the tutor's
 * mistakes tool, `answerKeyFor`), and a lesson question's key never reaches the tutor.
 */
const mistakeCards = (lecture: string, source: string, item: LearningMistake['question']['item'], response: ItemResponse): BoardCard[] => [
  { text: `${source} · ${lecture}\n\n${itemText(item)}`, color: 'ink' },
  { text: responseText(item, response), color: 'yellow' },
]
