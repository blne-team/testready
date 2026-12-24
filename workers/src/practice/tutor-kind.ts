import equal from 'fast-deep-equal'
import { z } from 'zod'
import { canLearn, itemText, responseText, solutionText, type TutorPlace } from '@testready/shared'
import { reviewableAnswer, slotAnswers } from '../catalog/unmoved-attempts'
import { idField } from '../platform/request'
import { publishedEvidenceReadable, tutorKind } from '../tutor/conversations'
import { LearningRepository, teachingUnchanged } from '../learning/repository'
import { ReviewedQuestions } from './unmoved'
import { fail } from '../platform/http'

/** What the Practice Tutor's first explanation answers, on the learner's behalf. */
const practiceExplanationRequest = 'Explain my answer to this question.'

/**
 * Practice Tutor conversations, each about one question the learner answered in an attempt, once its verdict is shown.
 * The first turn explains the learner's answer without a question of theirs; the tutor teaches from the guide and cited
 * sections of the lecture whose checkpoint holds the question, and a turn rests on that lecture and guide at the revisions
 * it was taught from (none when no lecture's checkpoint holds the question) and on published evidence.
 */
export const practiceTutor = tutorKind({
  read: 'ai.practice_explain',
  place: z.strictObject({ attemptId: idField, questionId: idField }),
  columns: (_c, place) => ({ attempt_id: place.attemptId, question_id: place.questionId }),
  reach: user => reviewableAnswer(user, 'c.attempt_id', 'c.question_id'),
  readable: user => `${teachingUnchanged(user, 'NULL')} AND ${publishedEvidenceReadable(user)}`,
  // The question as the learner saw it, and their answer.
  report: `(SELECT json_object('kind', 'practice', 'item', json(q.item), 'response', json(x.response))
    FROM attempt_items i JOIN ${slotAnswers()} JOIN catalog_questions q ON (q.release_id, q.id) = (i.release_id, i.question_id)
    WHERE (i.user_id, i.attempt_id, i.question_id) = (c.user_id, c.attempt_id, c.question_id))`,
  fields: {},
  async ask(c, { conversation }) {
    const { attemptId, questionId } = conversation.place as Extract<TutorPlace, { kind: 'practice' }>
    const attempts = new ReviewedQuestions(c)
    const reviewed = await attempts.reviewedQuestion(attemptId, questionId)
    if (!reviewed) return fail(c, 'attempt_not_found', 404)
    const { bankSlug, bankVersion, lectureId, view, key, response, correct, imageDescription } = reviewed
    const question = {
      prompt: itemText(view), ...(imageDescription && { imageDescription }), learnerAnswer: responseText(view, response), correct,
      correctAnswer: solutionText(key), ...(key.explanation && { explanation: key.explanation }),
    }
    const learning = new LearningRepository(c)
    const teaching = () => learning.practiceTeaching({ setId: bankSlug, version: bankVersion }, questionId, lectureId)
    const guide = await teaching()
    return {
      source: { kind: 'practice', attemptId, questionId, bankSlug, references: guide.references },
      teachingGuide: guide.instructions, searchCatalog: canLearn(c.get('actor'), 'ai.explain'), topic: view.prompt,
      context: { ...question, ...(guide.lesson && { lesson: guide.lesson }) },
      traceDetail: { questionVersion: { bankSlug, bankVersion, questionId } },
      stillAvailable: async () => equal(reviewed, await attempts.reviewedQuestion(attemptId, questionId)) && equal(guide, await teaching()),
      revisions: { lectureId: guide.id, lectureRevision: guide.lectureRevision, guideRevision: guide.guideRevision },
      opening: { request: practiceExplanationRequest, title: view.prompt },
    }
  },
})
