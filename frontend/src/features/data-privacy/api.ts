import type { AiTraceRetention, LectureFeedback, TutorReport, TutorReportSummary } from '@testready/shared'
import { hostedRequest, withQuery } from '@/app/http'
import { saveSessionSettings } from '@/app/session'

/** Owner-only site data policy and the records it governs. */
export const dataApi = {
  retention: (signal: AbortSignal) => hostedRequest<AiTraceRetention>('/manager/data/retention', signal),
  saveRetention: (input: AiTraceRetention, signal: AbortSignal) => saveSessionSettings<AiTraceRetention>('/manager/data/retention', signal, 'PUT', input),
  tutorReports: (cursor: string | null, signal: AbortSignal) =>
    hostedRequest<{ reports: TutorReportSummary[]; nextCursor: string | null }>(withQuery('/manager/data/tutor-reports', { cursor }), signal),
  tutorReport: (id: string, signal: AbortSignal) => hostedRequest<TutorReport>(`/manager/data/tutor-reports/${encodeURIComponent(id)}`, signal),
  lectureFeedback: (cursor: string | null, signal: AbortSignal) =>
    hostedRequest<{ feedback: LectureFeedback[]; nextCursor: string | null }>(withQuery('/manager/data/lecture-feedback', { cursor }), signal),
}
