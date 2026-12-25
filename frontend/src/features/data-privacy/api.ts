import type { LectureFeedback, TutorReport, TutorReportSummary } from '@testready/shared'
import { hostedRequest, withQuery } from '@/app/http'

/** What people chose to share with the staff. */
export const dataApi = {
  tutorReports: (cursor: string | null, signal: AbortSignal) =>
    hostedRequest<{ reports: TutorReportSummary[]; nextCursor: string | null }>(withQuery('/manager/data/tutor-reports', { cursor }), signal),
  tutorReport: (id: string, signal: AbortSignal) => hostedRequest<TutorReport>(`/manager/data/tutor-reports/${encodeURIComponent(id)}`, signal),
  lectureFeedback: (cursor: string | null, signal: AbortSignal) =>
    hostedRequest<{ feedback: LectureFeedback[]; nextCursor: string | null }>(withQuery('/manager/data/lecture-feedback', { cursor }), signal),
}
