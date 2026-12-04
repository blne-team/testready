import type { AiTraceRetention, PracticeTutorReport, PracticeTutorReportSummary } from '@testready/shared'
import { hostedRequest } from '@/app/http'

/** Owner-only site data policy and the records it governs. */
export function dataApi(signal: AbortSignal) {
  const request = <T>(path: string, method = 'GET', body?: unknown) => hostedRequest<T>(`/manager/data${path}`, signal, method, body)
  return {
    retention: () => request<AiTraceRetention>('/retention'),
    saveRetention: (input: AiTraceRetention) => request<AiTraceRetention>('/retention', 'PUT', input),
    tutorReports: (after?: string) => request<{ reports: PracticeTutorReportSummary[]; nextCursor: string | null }>(
      `/tutor-reports${after ? '?' + new URLSearchParams({ after }) : ''}`,
    ),
    tutorReport: (id: string) => request<PracticeTutorReport>(`/tutor-reports/${encodeURIComponent(id)}`),
  }
}
