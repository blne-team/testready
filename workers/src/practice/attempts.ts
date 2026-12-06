import { attemptReceiptLimits, type AttemptAction, type AttemptCommand, type SavedAttempt } from '@testready/shared'
import { gradeQuestion, type AnswerKey, type ShortAnswerJudge } from '../catalog/grading'
import { learnerModelErrorStatus, type LearnerModelError } from '../ai/learner-model'
import { digest } from '../platform/digest'
import type { AttemptChange, PracticeRepository } from './repository'

/**
 * The change `action` makes to an attempt in progress, a grading error, or null when the action is not allowed now. An
 * answer reads its question's key with `answerKey`, which is null when the question is not the attempt's or the learner
 * may no longer practise; the commit refuses any change once the attempt is over, as an exam is at its deadline.
 *
 * Practice moves one question at a time and answers each question once, with its verdict. An exam moves to any question,
 * replaces an answer until it is over, and may be submitted at any time; unanswered questions then count as wrong.
 */
async function transition(attempt: SavedAttempt, action: AttemptAction, answerKey: (questionId: string) => Promise<AnswerKey | null>,
  judge: ShortAnswerJudge): Promise<AttemptChange | LearnerModelError | null> {
  const { position, status, currentQuestion, questionCount } = attempt
  const exam = attempt.mode === 'exam'
  if (!currentQuestion) return null
  switch (action.type) {
    case 'move': {
      const next = action.position
      const canMove = exam || next === position - 1 || (next === position + 1 && currentQuestion.selected !== null)
      return canMove && next >= 0 && next < questionCount ? { position: next, status } : null
    }
    // A learner may end a practice session once they have answered a question; a lecture checkpoint asks every one.
    case 'finish':
      return exam || attempt.answered === questionCount || (attempt.answered > 0 && !attempt.checkpoint)
        ? { position, status: 'completed' } : null
    case 'answer': {
      if (currentQuestion.question.id !== action.questionId || (currentQuestion.selected !== null && !exam)) return null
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
  // A finished attempt comes back with its answered questions, so its summary can show them without another request.
  const current = await store.load(id, change.status === 'completed')
  if (!current) return { status: 404 as const, error: 'attempt_not_found' }
  return receipt?.action_digest === actionDigest
    ? { status: 200 as const, attempt: current, appliedRevision: receipt.revision }
    : { status: 409 as const, error: 'attempt_conflict', attempt: current }
}

/** Removes the receipts of attempt commands older than `attemptReceiptLimits.keptMs`. */
export async function removeExpiredReceipts(db: D1Database) {
  await db.prepare('DELETE FROM attempt_mutations WHERE created_at <= ?').bind(Date.now() - attemptReceiptLimits.keptMs).run()
}
