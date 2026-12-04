import type {
  AttemptCommand, AttemptPage, CatalogSet, CatalogVersion, Locale, PracticeExportPage, SavedAttempt, SavedPracticeTutorTurn, TutorConversationReply,
} from '@testready/shared'
import { hostedRequest, hostedStream } from '@/app/http'
import type { TutorRequest } from '@/tutor/useTutorConversation'

const attemptPath = (id: string) => `/practice/attempts/${encodeURIComponent(id)}`
const tutorPath = (attemptId: string) => `${attemptPath(attemptId)}/explain`

export const practiceApi = {
  sets: (signal: AbortSignal) => hostedRequest<{ sets: CatalogSet[] }>('/catalog/sets', signal),
  history: (signal: AbortSignal, cursor?: string) => hostedRequest<AttemptPage>(
    cursor ? `/practice/attempts?cursor=${encodeURIComponent(cursor)}` : '/practice/attempts', signal,
  ),
  export: (signal: AbortSignal, cursor: string | null) => hostedRequest<PracticeExportPage>(
    cursor ? `/practice/export?cursor=${encodeURIComponent(cursor)}` : '/practice/export', signal,
  ),
  attempt: (id: string, signal: AbortSignal) => hostedRequest<{ attempt: SavedAttempt }>(attemptPath(id), signal),
  start: (id: string, set: CatalogVersion, signal: AbortSignal) => hostedRequest<{ attempt: SavedAttempt }>(
    attemptPath(id), signal, 'PUT', { slug: set.slug, version: set.version },
  ),
  change: (id: string, command: AttemptCommand, signal: AbortSignal) => hostedRequest<{ attempt: SavedAttempt }>(
    attemptPath(id), signal, 'PATCH', command,
  ),
  /** Asks the Practice Tutor; `locale` is the learner's interface language, which the reply is written in. */
  explain: (attemptId: string, questionId: string, locale: Locale, { signal, followUp, image, onText }: TutorRequest) =>
    hostedStream<TutorConversationReply>(tutorPath(attemptId), signal, { questionId, locale, followUp, image }, onText),
  tutorHistory: (attemptId: string, questionId: string, signal: AbortSignal) =>
    hostedRequest<{ turns: SavedPracticeTutorTurn[] }>(`${tutorPath(attemptId)}?${new URLSearchParams({ questionId })}`, signal),
  reportTutor: (attemptId: string, questionId: string, turnId: string, signal: AbortSignal) =>
    hostedRequest<void>(`${tutorPath(attemptId)}/report`, signal, 'POST', { questionId, turnId, share: true }),
}
