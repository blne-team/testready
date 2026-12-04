import type {
  HostedAiConnectionInput, HostedAiCredentialRotationInput, HostedAiGroupRouteInput, HostedAiProfileInput, HostedAiSettingsInput, HostedAiSettingsView,
  PracticeTutorReport, PracticeTutorReportSummary,
} from '@testready/shared'
import { hostedRequest } from '@/app/http'

export function aiApi(signal: AbortSignal) {
  const request = <T>(path: string, method = 'GET', body?: unknown) => hostedRequest<T>(`/manager/ai${path}`, signal, method, body)
  return {
    settings: () => request<HostedAiSettingsView>(''),
    save: (input: HostedAiProfileInput) => request<HostedAiSettingsView>('', 'PUT', input),
    rotateCredential: (id: string, input: HostedAiCredentialRotationInput) =>
      request<HostedAiSettingsView>(`/credentials/${encodeURIComponent(id)}`, 'PUT', input),
    assignProfile: (groupId: string, input: HostedAiGroupRouteInput) =>
      request<HostedAiSettingsView>(`/groups/${encodeURIComponent(groupId)}`, 'PUT', input),
    models: (input: HostedAiConnectionInput) => request<{ models: string[] }>('/models', 'POST', input),
    test: (input: HostedAiSettingsInput) => request<{ ok: true }>('/test', 'POST', input),
    practiceTutorReports: (after?: string) => request<{ reports: PracticeTutorReportSummary[]; nextCursor: string | null }>(
      `/practice-tutor-reports${after ? '?' + new URLSearchParams({ after }) : ''}`,
    ),
    practiceTutorReport: (id: string) => request<PracticeTutorReport>(`/practice-tutor-reports/${encodeURIComponent(id)}`),
  }
}
