import type { AttemptAction, AttemptCommand, SavedAttempt, SavedQuestion } from '../../../packages/shared/src/saas'
import { matchesFillBlank } from '../../../packages/shared/src/fillBlankAnswer'
import { QuestionType, trueFalseOption } from '../../../packages/shared/src/types'
import { digest } from '../platform/digest'
import type { AttemptChange, PracticeRepository } from './repository'

type ShortAnswerError = 'ai_unavailable' | 'rate_limited' | 'sign_in_required' | 'not_allowed'
type ShortAnswerGrade = { correct: boolean; aiFeedback: string } | ShortAnswerError
type ShortAnswerGrader = (input: { stem: string; referenceAnswer: string; analysis: string; userAnswer: string; locale: string }) => Promise<ShortAnswerGrade>
type AnswerKey = { answer: string; analysis: string }

async function gradeAnswer(question: SavedQuestion['question'], locale: string, action: Extract<AttemptAction, { type: 'answer' }>, key: AnswerKey, judge: ShortAnswerGrader) {
  const selected = action.option
  const result = { questionId: action.questionId, selected }
  switch (question.type) {
    case QuestionType.TrueFalse:
      return /^[AB]$/.test(selected) ? { ...result, correct: selected === trueFalseOption(key.answer) } : null
    case QuestionType.SingleChoice:
    case QuestionType.MultiChoice:
      if (!/^[A-H]+$/.test(selected) || new Set(selected).size !== selected.length ||
        (question.type === QuestionType.SingleChoice && selected.length !== 1) ||
        [...selected].some(option => option.charCodeAt(0) - 65 >= question.options.length)) return null
      return { ...result, correct: [...selected].sort().join('') === key.answer }
    case QuestionType.FillBlank:
      return { ...result, correct: matchesFillBlank(selected, key.answer) }
    case QuestionType.ShortAnswer: {
      const assessment = await judge({
        stem: question.stem, referenceAnswer: key.answer, analysis: key.analysis, userAnswer: selected, locale,
      })
      return typeof assessment === 'string' ? assessment : { ...result, ...assessment }
    }
  }
}

async function transition(attempt: SavedAttempt, action: AttemptAction, key: AnswerKey | null, judge: ShortAnswerGrader): Promise<AttemptChange | ShortAnswerError | null> {
  const { position, status, currentQuestion, set } = attempt
  if (status !== 'in_progress' || !currentQuestion) return null
  switch (action.type) {
    case 'move': {
      const next = action.position
      const canMove = next === position - 1 || (next === position + 1 && currentQuestion.feedback !== null)
      return canMove && next >= 0 && next < set.questionCount ? { position: next, status } : null
    }
    case 'finish':
      return attempt.answered === set.questionCount ? { position, status: 'completed' } : null
    case 'answer': {
      if (!key || currentQuestion.question.id !== action.questionId || currentQuestion.feedback) return null
      const answer = await gradeAnswer(currentQuestion.question, set.locale, action, key, judge)
      return !answer || typeof answer === 'string' ? answer : { position, status, answer }
    }
  }
}

type PracticeStore = Pick<PracticeRepository, 'load' | 'receipt' | 'answerKey' | 'commit'>

export async function applyCommand(store: PracticeStore, id: string, command: AttemptCommand, judge: ShortAnswerGrader) {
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

  const key = action.type === 'answer' && attempt.currentQuestion?.question.id === action.questionId && !attempt.currentQuestion.feedback
    ? await store.answerKey(id, action.questionId) : null
  const change = await transition(attempt, action, key, judge)
  if (!change) return { status: 422 as const, error: 'invalid_action' }
  if (typeof change === 'string') return { status: change === 'rate_limited' ? 429 as const : change === 'sign_in_required' ? 401 as const : change === 'not_allowed' ? 403 as const : 503 as const, error: change }

  const committed = await store.commit(id, expectedRevision, mutationId, actionDigest, change)
  const receipt = committed ? { action_digest: actionDigest, revision: expectedRevision + 1 } : await store.receipt(id, mutationId)
  const current = await store.load(id)
  if (!current) return { status: 404 as const, error: 'attempt_not_found' }
  return receipt?.action_digest === actionDigest
    ? { status: 200 as const, attempt: current, appliedRevision: receipt.revision }
    : { status: 409 as const, error: 'attempt_conflict', attempt: current }
}
