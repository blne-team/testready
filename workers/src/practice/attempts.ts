import { attemptReceiptLimits, type AttemptAction, type AttemptCommand, type HostedErrorCode, type SavedAttempt } from '@testready/shared'
import type { Item } from '@testready/shared'
import { gradeResponse, judgeRefusalStatus, type JudgeRefusal, type WrittenAnswerJudge } from '../catalog/grading'
import { digest } from '../platform/digest'
import type { AttemptChange, PracticeRepository } from './repository'

/**
 * The change `action` makes to an attempt in progress, a grading error, or null when the action is not allowed now. An
 * answer reads the item at the attempt's position with `gradingKey`, which is null when the question is not that item or
 * the learner may no longer practise it; the commit refuses any change once the attempt is over, as an exam is at its
 * deadline.
 *
 * Practice moves one question at a time and answers each question once, with its verdict. An exam moves to any question,
 * replaces an answer until it is over, and may be submitted at any time; unanswered questions then count as wrong.
 */
async function transition(attempt: SavedAttempt, action: AttemptAction, gradingKey: (questionId: string) => Promise<Item | null>,
  judge: WrittenAnswerJudge): Promise<AttemptChange | JudgeRefusal | null> {
  const { position, status, currentQuestion, questionCount } = attempt
  const exam = attempt.mode === 'exam'
  if (!currentQuestion) return null
  switch (action.type) {
    case 'move': {
      const next = action.position
      const canMove = exam || next === position - 1 || (next === position + 1 && (currentQuestion.state === 'unavailable' || currentQuestion.response !== null))
      return canMove && next >= 0 && next < questionCount ? { position: next, status } : null
    }
    // A learner may end a practice session once they have answered a question; a lecture checkpoint asks every one.
    case 'finish':
      return exam || attempt.answered === questionCount || (attempt.answered > 0 && !attempt.checkpoint)
        ? { position, status: 'completed' } : null
    case 'answer': {
      if (currentQuestion.state !== 'available' || currentQuestion.question.id !== action.questionId || (currentQuestion.response !== null && !exam)) return null
      const item = await gradingKey(action.questionId)
      if (!item) return null
      const graded = await gradeResponse(item, action.response, judge)
      return !graded || typeof graded === 'string' ? graded : { position, status, answer: { response: action.response, ...graded } }
    }
  }
}

type PracticeStore = Pick<PracticeRepository, 'load' | 'receipt' | 'gradingKey' | 'commit'>

/** A command that did not apply: its status and error code, with the attempt as it is now when it conflicts. */
const refused = <S extends number>(status: S, error: HostedErrorCode, attempt?: SavedAttempt) => ({ status, error, attempt })

/**
 * Applies a learner's command to an attempt once: a replayed command returns the attempt it produced, a stale or repeated
 * mutation id is a conflict, and the change commits only if the attempt is still at the expected revision.
 */
export async function applyCommand(store: PracticeStore, id: string, command: AttemptCommand, judge: WrittenAnswerJudge) {
  const { expectedRevision, mutationId, action } = command
  const [attempt, actionDigest, previous] = await Promise.all([
    store.load(id), digest(JSON.stringify([expectedRevision, action])), store.receipt(id, mutationId),
  ])
  if (!attempt) return refused(404, 'attempt_not_found')
  if (previous?.action_digest === actionDigest) {
    return { status: 200 as const, attempt: attempt.revision >= previous.revision ? attempt : await store.load(id), appliedRevision: previous.revision }
  }
  if (previous || attempt.revision !== expectedRevision || attempt.status !== 'in_progress') {
    return refused(409, 'attempt_conflict', attempt)
  }

  const change = await transition(attempt, action, questionId => store.gradingKey(id, questionId), judge)
  if (!change) return refused(422, 'invalid_action')
  if (typeof change === 'string') return refused(judgeRefusalStatus[change], change)

  const committed = await store.commit(id, expectedRevision, mutationId, actionDigest, change)
  const receipt = committed ? { action_digest: actionDigest, revision: expectedRevision + 1 } : await store.receipt(id, mutationId)
  const current = await store.load(id)
  if (!current) return refused(404, 'attempt_not_found')
  return receipt?.action_digest === actionDigest
    ? { status: 200 as const, attempt: current, appliedRevision: receipt.revision }
    : refused(409, 'attempt_conflict', current)
}

/** Removes the receipts of attempt commands older than `attemptReceiptLimits.keptMs`. */
export async function removeExpiredReceipts(db: D1Database) {
  await db.prepare('DELETE FROM attempt_mutations WHERE created_at <= ?').bind(Date.now() - attemptReceiptLimits.keptMs).run()
}
