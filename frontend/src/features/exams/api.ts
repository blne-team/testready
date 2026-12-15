import type { AttemptExam, LearnerExamPage, SavedAttempt } from '@testready/shared'
import { hostedRequest, withQuery } from '@/app/http'

/** A timed exam's attempt, as its route shows it. */
export type SavedExam = SavedAttempt & { mode: 'exam'; exam: AttemptExam; set: null }

export const examsApi = {
  /** A page of the exams the learner can take, after the page whose `nextCursor` is `cursor` (null for the first). */
  list: (cursor: string | null, signal: AbortSignal) => hostedRequest<LearnerExamPage>(withQuery('/exams', { cursor }), signal),
  start: (examId: string, attemptId: string, revision: number, signal: AbortSignal) => hostedRequest<{ attempt: SavedAttempt }>(
    `/exams/${encodeURIComponent(examId)}/attempts/${encodeURIComponent(attemptId)}`, signal, 'PUT', { revision },
  ),
}
