import type { Item, ItemResponse, ItemView } from '@testready/shared'
import { answerKeyFor, reviewedAnswer, reviewedAnswers } from '../catalog/unmoved-attempts'
import { learningAccess, liveAccount } from '../platform/access-sql'
import { AccountRepository } from '../platform/request'

/** What the Practice Tutor reads of an attempt, by the old rules until the tutor moves to organizations. */
export class ReviewedQuestions extends AccountRepository {
  /**
   * A practice set question the learner answered in attempt `id`, with its key and their answer, for the Practice Tutor:
   * once its verdict shows, while they may use the Practice Tutor and see the key.
   */
  async reviewedQuestion(id: string, questionId: string) {
    const key = answerKeyFor('a.user_id', '?4', 'i')
    const row = await this.db.prepare(`
      SELECT q.item AS view, ${key} AS key, q.image_description AS imageDescription, x.response, x.correct,
        r.slug AS bankSlug, r.version AS bankVersion, a.lecture_id AS lectureId
      FROM ${reviewedAnswers()} JOIN catalog_releases r ON r.id = i.release_id
      JOIN catalog_questions q ON (q.release_id, q.id) = (i.release_id, i.question_id)
      WHERE ${reviewedAnswer('?1', '?2', '?3')} AND ${liveAccount('a.user_id', learningAccess('ai.practice_explain'), '?4')}
    `).bind(this.actor, id, questionId, await this.session)
      .first<{ view: string; key: string; imageDescription: string | null; response: string; correct: number; bankSlug: string; bankVersion: number; lectureId: string | null }>()
    if (!row) return null
    const { view, key: item, response, correct, ...rest } = row
    return { ...rest, view: JSON.parse(view) as ItemView, key: JSON.parse(item) as Item, response: JSON.parse(response) as ItemResponse, correct: correct === 1 }
  }
}
