import type { AttemptExam, LearnerExam, SavedAttempt } from '@testready/shared'
import { hostedRequest } from '@/app/http'

/** A timed exam's attempt, as its route shows it. */
export type SavedExam = SavedAttempt & { mode: 'exam'; exam: AttemptExam; set: null }

export const examsApi = {
  list: (signal: AbortSignal) => hostedRequest<{ exams: LearnerExam[] }>('/exams', signal),
  start: (examId: string, attemptId: string, revision: number, signal: AbortSignal) => hostedRequest<{ attempt: SavedAttempt }>(
    `/exams/${encodeURIComponent(examId)}/attempts/${encodeURIComponent(attemptId)}`, signal, 'PUT', { revision },
  ),
}
