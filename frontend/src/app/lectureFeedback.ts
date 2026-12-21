import type { LectureFeedbackKind } from '@testready/shared'
import type { TextKey } from '@/i18n/messages'

/** The name of each kind of lecture feedback, as the learner chooses it and the site's owner reads it. */
export const lectureFeedbackKindLabels: Record<LectureFeedbackKind, TextKey> = {
  error: 'lectureFeedbackError', unclear: 'lectureFeedbackUnclear', media: 'lectureFeedbackMedia', suggestion: 'lectureFeedbackSuggestion',
}
