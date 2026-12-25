import { attemptShowsVerdicts, type SavedAttempt } from '@testready/shared'

/** How a question of an attempt stands: not answered, answered without saying more, or answered rightly or wrongly. */
export type AnswerState = 'open' | 'answered' | 'right' | 'wrong'

/** How each question of an attempt stands, in order. One that keeps its verdicts to itself only says what is answered. */
export function answerStates(attempt: SavedAttempt): AnswerState[] {
  const [answered, wrong] = [new Set(attempt.answeredPositions), new Set(attempt.wrongPositions)]
  const given = attemptShowsVerdicts(attempt) ? 'right' : 'answered'
  return Array.from({ length: attempt.questionCount }, (_, position) => !answered.has(position) ? 'open' : wrong.has(position) ? 'wrong' : given)
}
