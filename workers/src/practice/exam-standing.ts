import type { AttemptExam } from '@testready/shared'

export interface ExamStandingRow { status: 'in_progress' | 'completed'; questionCount: number; answered: number; correct: number; passPercent: number; deadlineAt: number }

/** Where an exam attempt stands at `now`: it passes when its right answers reach the pass mark of all its questions, unanswered ones counting as wrong. */
export function examStanding({ status, questionCount, correct, passPercent, deadlineAt }: ExamStandingRow, now: number): Pick<AttemptExam, 'remainingMs' | 'passed'> {
  return status === 'completed' ? { remainingMs: 0, passed: correct * 100 >= passPercent * questionCount } : { remainingMs: Math.max(0, deadlineAt - now), passed: null }
}
