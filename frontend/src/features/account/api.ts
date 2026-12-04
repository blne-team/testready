import type { AccountPreferences, LearningExportPage, PracticeExportPage } from '@testready/shared'
import { hostedRequest } from '@/app/http'

const withCursor = (path: string, cursor: string | null) => cursor ? `${path}?${new URLSearchParams({ cursor })}` : path

/** The signed-in account's own preferences and data. */
export const accountApi = {
  updatePreferences: (preferences: AccountPreferences, signal: AbortSignal) =>
    hostedRequest<void>('/account/preferences', signal, 'PUT', preferences),
  learningExport: (cursor: string | null, signal: AbortSignal) =>
    hostedRequest<LearningExportPage>(withCursor('/learning/export', cursor), signal),
  practiceExport: (cursor: string | null, signal: AbortSignal) =>
    hostedRequest<PracticeExportPage>(withCursor('/practice/export', cursor), signal),
}
