import type {
  Locale, RecentTutorConversations, TutorConversationList, TutorConversationPage, TutorKind, TutorQuestion, TutorTranscription,
  TutorTrial, TutorTrialRequest, TutorTurnResult,
} from '@testready/shared'
import { hostedRequest, hostedStream, type TutorStreamUpdate } from '@/app/http'

/** What a conversation is about, as a list query and a first question name it: a kind's place fields. */
export type ConversationPlace = NonNullable<TutorQuestion['place']>

const conversationPath = (id: string) => `/tutor/conversations/${encodeURIComponent(id)}`

/** A place as a query names it: the kind and the place's fields, with `extra` query values. */
function placeQuery(kind: TutorKind, place: ConversationPlace, extra: [string, string][] = []) {
  const fields = Object.entries(place).filter((entry): entry is [string, string] => typeof entry[1] === 'string')
  return new URLSearchParams([['kind', kind], ...fields, ...extra])
}

/** The tutor conversations of every kind: Search's, Practice's and a learning's. */
export const tutorConversations = {
  /** One place's conversations, newest first, or the page after `cursor`. */
  list: (kind: TutorKind, place: ConversationPlace, cursor: string | undefined, signal: AbortSignal) =>
    hostedRequest<TutorConversationList>(`/tutor/conversations?${placeQuery(kind, place, cursor ? [['cursor', cursor]] : [])}`, signal),
  /** The learner's latest conversations of `kind` across its places, each named by what it is about. */
  recent: (kind: TutorKind, signal: AbortSignal) =>
    hostedRequest<RecentTutorConversations>(`/tutor/conversations/recent?${new URLSearchParams({ kind })}`, signal),
  /** A spoken question for a conversation at the place, as text in `locale`. */
  transcribe: (kind: TutorKind, place: ConversationPlace, locale: Locale, audio: Blob, signal: AbortSignal) =>
    hostedRequest<TutorTranscription>(`/tutor/transcriptions?${placeQuery(kind, place, [['locale', locale]])}`, signal, 'POST', audio),
  /** A page of the conversation's turns: the latest, or those before turn `before`. */
  open: (id: string, signal: AbortSignal, before?: number) =>
    hostedRequest<TutorConversationPage>(conversationPath(id) + (before === undefined ? '' : `?before=${before}`), signal),
  /** Asks one question, streaming the reply; the first question creates the conversation. */
  ask: (id: string, question: TutorQuestion, signal: AbortSignal, onText: (event: TutorStreamUpdate) => void) =>
    hostedStream<TutorTurnResult>(`${conversationPath(id)}/turns`, signal, question, onText),
  remove: (id: string, signal: AbortSignal) => hostedRequest<void>(conversationPath(id), signal, 'DELETE'),
  /** Adds a message to the run in progress, which the tutor reads before it goes on. */
  steer: (runId: string, text: string, signal: AbortSignal) =>
    hostedRequest<void>(`/tutor/runs/${encodeURIComponent(runId)}/steers`, signal, 'POST', { text }),
  /** Stops the run in progress. */
  stop: (runId: string, signal: AbortSignal) => hostedRequest<void>(`/tutor/runs/${encodeURIComponent(runId)}/stop`, signal, 'POST'),
  /** Shares one turn with the site owner. */
  report: (turnId: string, signal: AbortSignal) =>
    hostedRequest<void>(`/tutor/turns/${encodeURIComponent(turnId)}/report`, signal, 'POST', { share: true }),
}

/** Staff try a draft tutor configuration, a skill or a learning's guide, on a sample question. */
export const tryTutor = (request: TutorTrialRequest, signal: AbortSignal) =>
  hostedRequest<TutorTrial>('/tutor/trials', signal, 'POST', request)
