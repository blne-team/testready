import { pageLimits, type ItemPage, type LearningMistake } from '@testready/shared'
import { learningOpens, lectureOpens } from '../access/sql/conditions'
import { ScopedRepository, withMe } from '../access/repository'
import { itemKey, itemQuestion, itemQuestionFields, itemQuestionJoin, keyShown, learningMistakes, mistakeAnswer, mistakeOrder, openMistakes, type ItemQuestionRow, type MistakeAnswerRow } from '../catalog/questions/attempts'
import { setOpens } from '../catalog/questions/releases'
import { bytePage, bytePageOf } from '../platform/web/http'
import { sortCursorOf, type SortCursor } from '../platform/web/request'

type MistakeRow = ItemQuestionRow & MistakeAnswerRow & {
  in_lecture: string; title: string; checkpoint: number; module_position: number; module_id: string; lecture_position: number; item_order: number; question_id: string; page_start: number
}

/** The learner's open mistakes in a learning. */
export class Mistakes extends ScopedRepository {
  /** A page of them, in syllabus order; null when the learning does not open. */
  async inLearning(learning: string, cursor: SortCursor | null): Promise<ItemPage<LearningMistake> | null> {
    const bounds = { count: pageLimits.reviewQuestions, bytes: pageLimits.reviewBytes }
    const order = mistakeOrder.join(', ')
    const rows = `SELECT found.*, length(CAST(IFNULL(item, '') || IFNULL(lessonItem, '') || IFNULL(key, '') || response || IFNULL(ai_feedback, '') AS BLOB)) AS size FROM (
      SELECT li.*, ${itemQuestionFields('li')}, CASE WHEN ${keyShown('li', 'li.practice_set_id')} THEN ${itemKey('li')} END AS key FROM learning_mistakes li ${itemQuestionJoin('li')}
      WHERE li.learning_id = ?3 ${cursor ? `AND (${mistakeOrder.map(column => `li.${column}`).join(', ')}) > (?4, ?5, ?6, ?7, ?8, ?9, ?10)` : ''}) found ORDER BY ${order}`
    const [opens, found] = await this.db.batch([
      this.prepare(`SELECT 1 FROM learnings g WHERE g.organization_id = ?1 AND g.id = ?3 AND ${learningOpens('g')}`, learning),
      this.prepare(`${withMe}, ${openMistakes}, ${learningMistakes(`g.id = ?3 AND ${lectureOpens('l', 'g')}`, (set, collection) => setOpens(set, collection))} ${bytePage(rows, order, bounds)}`, learning, ...cursor ?? []),
    ])
    if (!opens!.results.length) return null
    const { page, last } = bytePageOf(found!.results as MistakeRow[], bounds)
    return {
      items: page.flatMap(row => {
        const question = itemQuestion(row)
        return question ? [{ lecture: { id: row.in_lecture, title: row.title }, source: row.checkpoint ? 'checkpoint' : 'lesson', question, ...mistakeAnswer(row) } satisfies LearningMistake] : []
      }),
      nextCursor: last ? sortCursorOf(last.module_position, last.module_id, last.lecture_position, last.in_lecture, last.checkpoint, last.item_order, last.question_id) : null,
    }
  }
}
export const mistakeCursorSize = mistakeOrder.length
