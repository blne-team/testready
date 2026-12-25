import type { AssistantChange, AssistantConversation, AssistantConversationPage, AssistantEvent, AssistantQuestion, AssistantSpeech } from '@testready/shared'
import { about } from '@/app/data'
import { withQuery } from '@/app/http'
import { orgEvents, orgFile, orgRead, orgUrl } from '@/app/organization'

const talks = about('assistant')

/** Where a picture they showed is. */
export const pictureUrl = (id: string) => orgUrl(`/assistant/pictures/${id}`)

/** The person's own conversations with the assistant. */
export const assistantApi = {
  list: () => talks.list<AssistantConversation>('/assistant/conversations'),
  read: (id: string, before: number | null, signal: AbortSignal) => orgRead<AssistantConversationPage>(withQuery(`/assistant/conversations/${id}`, { before: before === null ? null : String(before) }), signal),
  remove: (id: string, signal: AbortSignal) => talks.send<void>(`/assistant/conversations/${id}`, signal, 'DELETE'),
  /** Whether their organization may look at copies of them. */
  keep: (saveConversations: boolean, signal: AbortSignal) => talks.send<void>('/preferences', signal, 'PUT', { saveConversations }),
  ask: (conversation: string, question: AssistantQuestion, signal: AbortSignal, on: (event: AssistantEvent) => void) =>
    orgEvents(`/assistant/conversations/${conversation}/turns`, signal, question, on).finally(talks.changed),
  /** Writes down what they said, a speech clip in the language `locale`. */
  hear: (clip: Blob, locale: string, signal: AbortSignal) => talks.send<AssistantSpeech>(withQuery('/assistant/speech', { locale }), signal, 'POST', clip),
  /** Stores a picture before the question that shows it; storing it again is no matter. */
  show: (id: string, picture: Blob, signal: AbortSignal) => orgFile<void>(`/assistant/pictures/${id}`, picture, signal),
  /** Takes a draft's change back, carries out what was proposed, or turns it down. */
  settle: (change: string, how: 'undo' | 'press' | 'decline', signal: AbortSignal) => talks.send<AssistantChange>(`/assistant/changes/${change}/${how}`, signal, 'POST'),
  /** Sent even as the page goes away. */
  stop: (run: string) => talks.send<void>(`/assistant/runs/${run}/stop`, new AbortController().signal, 'POST', undefined, { keepalive: true }),
}
