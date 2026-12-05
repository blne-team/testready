import type { AttemptAction, AttemptCommand, SavedAttempt } from '@testready/shared'
import { gradeQuestion, type AnswerKey, type ShortAnswerJudge } from '../catalog/grading'
import { learnerModelErrorStatus, type LearnerModelError } from '../ai/learner-model'
import { digest } from '../platform/digest'
import type { AttemptChange, PracticeRepository } from './repository'

/**
 * The change `action` makes to an attempt in progress, a grading error, or null when the action is not allowed now. An
 * answer reads its question's key with `answerKey`, which is null once the learner may no longer submit.
 */
async function transition(attempt: SavedAttempt, action: AttemptAction, answerKey: (questionId: string) => Promise<AnswerKey | null>,
  judge: ShortAnswerJudge): Promise<AttemptChange | LearnerModelError | null> {
  const { position, status, currentQuestion, set } = attempt
  if (!currentQuestion) return null
  switch (action.type) {
    case 'move': {
      const next = action.position
      const canMove = next === position - 1 || (next === position + 1 && currentQuestion.feedback !== null)
      return canMove && next >= 0 && next < set.questionCount ? { position: next, status } : null
    }
    case 'finish':
      return attempt.answered === set.questionCount ? { position, status: 'completed' } : null
    case 'answer': {
      if (currentQuestion.question.id !== action.questionId || currentQuestion.feedback) return null
      const key = await answerKey(action.questionId)
      if (!key) return null
      const graded = await gradeQuestion(currentQuestion.question, action.option, key, judge)
      return !graded || typeof graded === 'string' ? graded : { position, status, answer: { questionId: action.questionId, selected: action.option, ...graded } }
    }
  }
}

type PracticeStore = Pick<PracticeRepository, 'load' | 'receipt' | 'answerKey' | 'commit'>

/**
 * Applies a learner's command to an attempt once: a replayed command returns the attempt it produced, a stale or repeated
 * mutation id is a conflict, and the change commits only if the attempt is still at the expected revision.
 */
export async function applyCommand(store: PracticeStore, id: string, command: AttemptCommand, judge: ShortAnswerJudge) {
  const { expectedRevision, mutationId, action } = command
  const [attempt, actionDigest, previous] = await Promise.all([
    store.load(id), digest(JSON.stringify([expectedRevision, action])), store.receipt(id, mutationId),
  ])
  if (!attempt) return { status: 404 as const, error: 'attempt_not_found' }
  if (previous?.action_digest === actionDigest) {
    return { status: 200 as const, attempt: attempt.revision >= previous.revision ? attempt : await store.load(id), appliedRevision: previous.revision }
  }
  if (previous || attempt.revision !== expectedRevision || attempt.status !== 'in_progress') {
    return { status: 409 as const, error: 'attempt_conflict', attempt }
  }

  const change = await transition(attempt, action, questionId => store.answerKey(id, questionId), judge)
  if (!change) return { status: 422 as const, error: 'invalid_action' }
  if (typeof change === 'string') return { status: learnerModelErrorStatus[change], error: change }

  const committed = await store.commit(id, expectedRevision, mutationId, actionDigest, change)
  const receipt = committed ? { action_digest: actionDigest, revision: expectedRevision + 1 } : await store.receipt(id, mutationId)
  const current = await store.load(id)
  if (!current) return { status: 404 as const, error: 'attempt_not_found' }
  return receipt?.action_digest === actionDigest
    ? { status: 200 as const, attempt: current, appliedRevision: receipt.revision }
    : { status: 409 as const, error: 'attempt_conflict', attempt: current }
}
