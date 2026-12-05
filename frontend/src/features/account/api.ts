import type { AccountPreferences, AgentConnection, AgentConsentDecision, AgentConsentOutcome, AgentConsentRequest, LearningExportPage, PracticeExportPage } from '@testready/shared'
import { hostedRequest } from '@/app/http'

const withCursor = (path: string, cursor: string | null) => cursor ? `${path}?${new URLSearchParams({ cursor })}` : path

/** The signed-in account's own preferences, data and agent connections. */
export const accountApi = {
  updatePreferences: (preferences: AccountPreferences, signal: AbortSignal) =>
    hostedRequest<void>('/account/preferences', signal, 'PUT', preferences),
  learningExport: (cursor: string | null, signal: AbortSignal) =>
    hostedRequest<LearningExportPage>(withCursor('/learning/export', cursor), signal),
  practiceExport: (cursor: string | null, signal: AbortSignal) =>
    hostedRequest<PracticeExportPage>(withCursor('/practice/export', cursor), signal),
  consent: (query: string, signal: AbortSignal) => hostedRequest<AgentConsentRequest>(`/oauth/consent?${query}`, signal),
  decideConsent: (input: AgentConsentDecision, signal: AbortSignal) =>
    hostedRequest<AgentConsentOutcome>('/oauth/consent', signal, 'POST', input),
  agents: (signal: AbortSignal) => hostedRequest<{ agents: AgentConnection[] }>('/account/agents', signal),
  disconnectAgent: (id: string, signal: AbortSignal) =>
    hostedRequest<void>(`/account/agents/${encodeURIComponent(id)}`, signal, 'DELETE'),
}
