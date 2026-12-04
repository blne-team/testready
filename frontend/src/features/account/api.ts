import type { AccountPreferences, LearningExportPage } from '@testready/shared'
import { hostedRequest } from '@/app/http'

/** The signed-in account's own preferences and data. */
export const accountApi = {
  updatePreferences: (preferences: AccountPreferences, signal: AbortSignal) =>
    hostedRequest<void>('/account/preferences', signal, 'PUT', preferences),
  learningExport: (cursor: string | null, signal: AbortSignal) =>
    hostedRequest<LearningExportPage>(`/learning/export${cursor ? `?${new URLSearchParams({ cursor })}` : ''}`, signal),
}
