import type { AiTraceRetention, PracticeTutorReport, PracticeTutorReportSummary } from '@testready/shared'
import { hostedRequest } from '@/app/http'

/** Owner-only site data policy and the records it governs. */
export function dataApi(signal: AbortSignal) {
  const request = <T>(path: string, method = 'GET', body?: unknown) => hostedRequest<T>(`/manager/data${path}`, signal, method, body)
  return {
    retention: () => request<AiTraceRetention>('/retention'),
    saveRetention: (input: AiTraceRetention) => request<AiTraceRetention>('/retention', 'PUT', input),
    tutorReports: (cursor?: string) => request<{ reports: PracticeTutorReportSummary[]; nextCursor: string | null }>(
      `/tutor-reports${cursor ? '?' + new URLSearchParams({ cursor }) : ''}`,
    ),
    tutorReport: (id: string) => request<PracticeTutorReport>(`/tutor-reports/${encodeURIComponent(id)}`),
  }
}
