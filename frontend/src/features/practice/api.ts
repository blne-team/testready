import type { AttemptPage, CatalogSet, Locale, SavedPracticeTutorTurn, TutorConversationReply } from '@testready/shared'
import { attemptPath } from '@/app/attempts'
import { hostedRequest, hostedStream } from '@/app/http'
import type { TutorRequest } from '@/tutor/useTutorConversation'

const tutorPath = (attemptId: string) => `${attemptPath(attemptId)}/explain`

export const practiceApi = {
  sets: (signal: AbortSignal) => hostedRequest<{ sets: CatalogSet[] }>('/catalog/sets', signal),
  history: (signal: AbortSignal, cursor?: string) => hostedRequest<AttemptPage>(
    cursor ? `/practice/attempts?cursor=${encodeURIComponent(cursor)}` : '/practice/attempts', signal,
  ),
  /** Asks the Practice Tutor; `locale` is the learner's interface language, which the reply is written in. */
  explain: (attemptId: string, questionId: string, locale: Locale, { signal, followUp, image, onText }: TutorRequest) =>
    hostedStream<TutorConversationReply>(tutorPath(attemptId), signal, { questionId, locale, followUp, image }, onText),
  tutorHistory: (attemptId: string, questionId: string, signal: AbortSignal) =>
    hostedRequest<{ turns: SavedPracticeTutorTurn[] }>(`${tutorPath(attemptId)}?${new URLSearchParams({ questionId })}`, signal),
  reportTutor: (attemptId: string, questionId: string, turnId: string, signal: AbortSignal) =>
    hostedRequest<void>(`${tutorPath(attemptId)}/report`, signal, 'POST', { questionId, turnId, share: true }),
}
