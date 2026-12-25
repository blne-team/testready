import type { AiCapability } from '@testready/shared'
import type { TextKey } from '@/i18n/messages'

/** What each capability is for. */
export const mediaWords = { speech: 'aiSpeechFor', transcription: 'aiTranscriptionFor', image: 'aiImagesFor' } as const satisfies Record<AiCapability, TextKey>
