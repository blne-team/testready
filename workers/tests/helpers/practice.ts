import { newId, practiceSetRequests, type AttemptAction, type AttemptReviewPage, type AttemptStart, type AttemptSummary, type ItemPage, type ItemResponse, type LearnerExam, type LearnerSet, type LearningMistake, type Question, type SavedAttempt, type SavedQuestion } from '@testready/shared'
import { expect } from 'vitest'
import { expectStatus, json } from './api'
import { choose, question } from './fixtures'
import type { TestMember, TestOrganization } from './organizations'

/** `count` choice questions whose right answer is B. */
export const choices = (count: number, prefix = 'Question') => Array.from({ length: count }, (_, index) => question(`${prefix} ${index + 1}`))

/** Saves `questions` as a practice set of `collection` and publishes it; saved over its draft at `revision` when it has one. */
export async function publishSet(org: TestOrganization, collection: string, questions: Question[], { title = 'Set', examOnly = false, id = newId(), revision = null as number | null } = {}) {
  // Sent in the requests the editor sends, each at the revision the one before answered.
  for (const request of practiceSetRequests({ collectionId: collection, title, examOnly }, { questions: questions.map((entry, position) => ({ ...entry, position })), moved: [], removed: [] })) {
    revision = (await json(await org.call(org.owner, `/practice-sets/${id}`, 'PUT', { ...request, revision }))).practiceSet.revision
  }
  await expectStatus(org.call(org.owner, `/practice-sets/${id}/publication`, 'PUT', { revision }), 200)
  return id
}
/** Saves an exam of `collection` and publishes it. */
export async function publishExam(org: TestOrganization, collection: string, sections: { setId: string; count: number }[], { title = 'Mock exam', minutes = 30, passPercent = 60, id = newId(), revision = null as number | null } = {}) {
  const saved = await json(await org.call(org.owner, `/exams/${id}`, 'PUT', { collectionId: collection, title, minutes, passPercent, sections, revision }))
  await expectStatus(org.call(org.owner, `/exams/${id}/publication`, 'PUT', { revision: saved.exam.revision }), 200)
  return id
}

/** What `who` does in Practice. */
export function practising(org: TestOrganization, who: TestMember) {
  const path = (id: string) => `/practice/attempts/${id}`
  const send = (id: string, expectedRevision: number, action: AttemptAction, mutationId = newId()) => org.call(who, path(id), 'PATCH', { expectedRevision, mutationId, action })
  const act = async (attempt: SavedAttempt, action: AttemptAction): Promise<SavedAttempt> => (await json(await send(attempt.id, attempt.revision, action))).attempt
  return {
    sets: async () => (await json(await org.call(who, '/practice/sets')) as ItemPage<LearnerSet>).items,
    exams: async () => (await json(await org.call(who, '/practice/exams')) as ItemPage<LearnerExam>).items,
    mistakes: async (learning: string) => (await json(await org.call(who, `/learnings/${learning}/mistakes`)) as ItemPage<LearningMistake>).items,
    history: async () => (await json(await org.call(who, '/practice/attempts')) as ItemPage<AttemptSummary>).items,
    tryStart: (start: AttemptStart, id = newId()) => org.call(who, path(id), 'PUT', start),
    start: async (start: AttemptStart, id = newId()): Promise<SavedAttempt> => (await json(await org.call(who, path(id), 'PUT', start))).attempt,
    read: (id: string) => org.call(who, path(id)),
    send, act,
    /** Answers the question the attempt is at with the option of `letter`, or with `response`. */
    answer: (attempt: SavedAttempt, response: ItemResponse | string) => {
      expect(attempt.currentQuestion?.state).toBe('available')
      return act(attempt, { type: 'answer', questionId: (attempt.currentQuestion as SavedQuestion).question.id, response: typeof response === 'string' ? choose(response) : response })
    },
    move: (attempt: SavedAttempt, position: number) => act(attempt, { type: 'move', position }),
    finish: (attempt: SavedAttempt) => act(attempt, { type: 'finish' }),
    /** Every question of a finished attempt's review, a page at a time. */
    async review(id: string) {
      const slots: AttemptReviewPage['items'] = []
      let cursor: string | null = null
      do {
        const page: AttemptReviewPage = await json(await org.call(who, `${path(id)}/review${cursor === null ? '' : `?cursor=${cursor}`}`))
        slots.push(...page.items)
        cursor = page.nextCursor
      } while (cursor !== null)
      return slots
    },
  }
}
/** The question a slot shows. */
export const shown = (slot: SavedAttempt['currentQuestion']) => slot as SavedQuestion
