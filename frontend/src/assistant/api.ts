import type { AssistantChange, AssistantConversation, AssistantConversationPage, AssistantEvent, AssistantQuestion, AssistantRunning, AssistantSpeech } from '@testready/shared'
import { about } from '@/app/requests/data'
import { withQuery } from '@/app/requests/http'
import { orgEvents, orgFile, orgRead, orgUrl } from '@/app/access/organization'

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
    orgEvents(`/assistant/conversations/${conversation}/turns`, signal, on, question).finally(talks.changed),
  /** The conversation in which they are being answered now, on this page or another; null when there is none. */
  running: (signal: AbortSignal) => orgRead<AssistantRunning | null>('/assistant/running', signal),
  /** The answer that is on its way in a conversation: what came of it so far, and then the rest. */
  follow: (conversation: string, signal: AbortSignal, on: (event: AssistantEvent) => void) =>
    orgEvents(`/assistant/conversations/${conversation}/run`, signal, on).finally(talks.changed),
  /** Writes down what they said, a speech clip in the language `locale`. */
  hear: (clip: Blob, locale: string, signal: AbortSignal) => talks.send<AssistantSpeech>(withQuery('/assistant/speech', { locale }), signal, 'POST', clip),
  /** Stores a picture before the question that shows it; storing it again is no matter. */
  show: (id: string, picture: Blob, signal: AbortSignal) => orgFile<void>(`/assistant/pictures/${id}`, picture, signal),
  /** Takes a draft's change back, carries out what was proposed, or turns it down. */
  settle: (change: string, how: 'undo' | 'press' | 'decline', signal: AbortSignal) => talks.send<AssistantChange>(`/assistant/changes/${change}/${how}`, signal, 'POST'),
  /** Sent even as the page goes away. */
  stop: (conversation: string, run: string) => talks.send<void>(`/assistant/conversations/${conversation}/runs/${run}/stop`, new AbortController().signal, 'POST', undefined, { keepalive: true }),
}
