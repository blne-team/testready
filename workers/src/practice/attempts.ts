import { attemptReceiptLimits, type AttemptAction, type AttemptCommand, type HostedErrorCode, type SavedAttempt } from '@testready/shared'
import { attemptRules } from '../catalog/questions/attempts'
import { gradeResponse, judgeRefusalStatus, type WrittenAnswerJudge } from '../catalog/questions/grading'
import { digest } from '../platform/crypto/digest'
import type { AttemptChange, Attempts, AttemptState } from './repository'

/** A command that did not apply: its status and code, with the attempt as it is now when it has moved on. */
const refused = <S extends 403 | 404 | 409 | 422 | (typeof judgeRefusalStatus)[keyof typeof judgeRefusalStatus]>(status: S, error: HostedErrorCode, current?: SavedAttempt) => ({ status, error, current })
type Refused = ReturnType<typeof refused>

const actions: { [Type in AttemptAction['type']]: (state: AttemptState, action: Extract<AttemptAction, { type: Type }>, judge: WrittenAnswerJudge) => Promise<AttemptChange | Refused> | AttemptChange | Refused } = {
  move: ({ questionCount }, { position }) => position < questionCount ? { position, status: 'in_progress' } : refused(422, 'invalid_action'),
  finish: ({ position }) => ({ position, status: 'completed' }),
  /** The question must be the one the attempt is at. Where answers stand, a question is answered once: its verdict has been seen. */
  async answer({ position, kind, answered, mayAnswer, questionId, item }, { questionId: asked, response }, judge) {
    if (!mayAnswer) return refused(403, 'not_allowed')
    if (questionId !== asked || !item || (answered && attemptRules[kind].answers === 'stand')) return refused(422, 'invalid_action')
    const graded = await gradeResponse(item, response, judge)
    if (graded === null) return refused(422, 'invalid_action')
    return typeof graded === 'string' ? refused(judgeRefusalStatus[graded], graded) : { position, status: 'in_progress', answer: { response, ...graded } }
  },
}
const changeOf = <Type extends AttemptAction['type']>(state: AttemptState, action: Extract<AttemptAction, { type: Type }>, judge: WrittenAnswerJudge) => actions[action.type as Type](state, action, judge)

/**
 * Applies a learner's command to an attempt once. A repeated command answers the attempt without changing it again; one
 * for an earlier revision, or with a mutation id used for something else, is a conflict. Grading may take a while, so the
 * write checks again that the attempt stands where it did and that the learner may still answer.
 */
export async function applyCommand(attempts: Pick<Attempts, 'state' | 'commit' | 'load'>, id: string, { expectedRevision, mutationId, action }: AttemptCommand, judge: WrittenAnswerJudge) {
  const actionDigest = await digest(JSON.stringify([expectedRevision, action]))
  const now = async (or: (attempt: SavedAttempt) => { status: 200; attempt: SavedAttempt } | Refused) => {
    const saved = await attempts.load(id)
    return saved ? or(saved.attempt) : refused(404, 'not_found')
  }
  const applied = (attempt: SavedAttempt) => ({ status: 200 as const, attempt })
  const conflict = (attempt: SavedAttempt) => refused(409, 'attempt_conflict', attempt)

  const state = await attempts.state(id, mutationId)
  if (!state) return refused(404, 'not_found')
  if (state.applied) return now(state.applied.digest === actionDigest ? applied : conflict)
  if (state.over || state.revision !== expectedRevision) return now(conflict)
  const change = await changeOf(state, action, judge)
  if ('error' in change) return change
  if (await attempts.commit(id, expectedRevision, mutationId, actionDigest, change)) return now(applied)
  // Something changed since: the same command arrived twice, the learner may no longer answer, or the attempt moved on.
  const after = await attempts.state(id, mutationId)
  if (after?.applied?.digest === actionDigest) return now(applied)
  return after && change.answer && !after.mayAnswer ? refused(403, 'not_allowed') : now(conflict)
}

/** Removes the receipts of attempt commands older than `attemptReceiptLimits.keptMs`. */
export async function removeExpiredReceipts(db: D1Database) {
  await db.prepare('DELETE FROM attempt_mutations WHERE created_at <= ?').bind(Date.now() - attemptReceiptLimits.keptMs).run()
}
