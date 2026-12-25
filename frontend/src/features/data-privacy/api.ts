import type { LectureFeedback } from '@testready/shared'
import { hostedRequest, withQuery } from '@/app/http'

/** What people chose to share with the staff. */
export const dataApi = {
  lectureFeedback: (cursor: string | null, signal: AbortSignal) =>
    hostedRequest<{ feedback: LectureFeedback[]; nextCursor: string | null }>(withQuery('/manager/data/lecture-feedback', { cursor }), signal),
}
