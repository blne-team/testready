import type { Locale, QuestionMatch, TutorConversationReply } from '@testready/shared'
import { hostedRequest, hostedStream } from '@/app/http'
import type { TutorRequest } from '@/tutor/useTutorConversation'

export const searchApi = {
  questions: (query: string, signal: AbortSignal) =>
    hostedRequest<{ matches: QuestionMatch[] }>(`/tools/search?${new URLSearchParams({ q: query })}`, signal),
  explain: (query: string, locale: Locale, { signal, followUp, image, onText }: TutorRequest) =>
    hostedStream<TutorConversationReply & { matches: QuestionMatch[] }>('/tools/explain', signal, { query, locale, followUp, image }, onText),
}
