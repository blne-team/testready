import type { AiCapability } from '@testready/shared'
import type { TextKey } from '@/i18n/messages'
import { domainIcons } from '@/ui/domainIcons'

/** The name of each media capability. */
export const mediaLabels = {
  speech: 'workspaceAiSpeech', transcription: 'workspaceAiTranscription', image: 'workspaceAiImages',
} as const satisfies Record<AiCapability, TextKey>

/** The icon of each media capability. */
export const mediaIcons = {
  speech: domainIcons.speech, transcription: domainIcons.transcription, image: domainIcons.imageGeneration,
} as const satisfies Record<AiCapability, unknown>
