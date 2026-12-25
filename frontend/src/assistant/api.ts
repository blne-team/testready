import type { AssistantChange, AssistantConversation, AssistantConversationPage, AssistantEvent, AssistantQuestion, AssistantSpeech, ItemPage } from '@testready/shared'
import { withQuery } from '@/app/http'
import { orgEvents, orgFile, orgRequest, orgUrl } from '@/app/organization'

/** Where a picture they showed is. */
export const pictureUrl = (id: string) => orgUrl(`/assistant/pictures/${id}`)

/** The person's own conversations with the assistant. */
export const assistantApi = {
  list: (cursor: string | null, signal: AbortSignal) => orgRequest<ItemPage<AssistantConversation>>(withQuery('/assistant/conversations', { cursor }), signal),
  read: (id: string, before: number | null, signal: AbortSignal) => orgRequest<AssistantConversationPage>(withQuery(`/assistant/conversations/${id}`, { before: before === null ? null : String(before) }), signal),
  remove: (id: string, signal: AbortSignal) => orgRequest<void>(`/assistant/conversations/${id}`, signal, 'DELETE'),
  /** Whether their organization may look at copies of them. */
  keep: (saveConversations: boolean, signal: AbortSignal) => orgRequest<void>('/preferences', signal, 'PUT', { saveConversations }),
  ask: (conversation: string, question: AssistantQuestion, signal: AbortSignal, on: (event: AssistantEvent) => void) => orgEvents(`/assistant/conversations/${conversation}/turns`, signal, question, on),
  /** Writes down what they said, a speech clip in the language `locale`. */
  hear: (clip: Blob, locale: string, signal: AbortSignal) => orgRequest<AssistantSpeech>(withQuery('/assistant/speech', { locale }), signal, 'POST', clip),
  /** Stores a picture before the question that shows it; storing it again is no matter. */
  show: (id: string, picture: Blob, signal: AbortSignal) => orgFile<void>(`/assistant/pictures/${id}`, picture, signal),
  /** Takes a draft's change back, carries out what was proposed, or turns it down. */
  settle: (change: string, how: 'undo' | 'press' | 'decline', signal: AbortSignal) => orgRequest<AssistantChange>(`/assistant/changes/${change}/${how}`, signal, 'POST'),
  /** Sent even as the page goes away. */
  stop: (run: string) => orgRequest<void>(`/assistant/runs/${run}/stop`, new AbortController().signal, 'POST', undefined, { keepalive: true }),
}
