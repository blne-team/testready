import type { DraftGenerationInput, DraftQuestion, Locale, QuestionMatch, SavedPracticeTutorTurn, TutorFollowUp, TutorReply } from '@exameow/shared'
import { hostedRequest } from './hosted'

const practiceTutorPath = (attemptId: string) => `/practice/attempts/${encodeURIComponent(attemptId)}/explain`

export const learningTools = {
  generate: (input: DraftGenerationInput, signal: AbortSignal) =>
    hostedRequest<{ questions: DraftQuestion[] }>('/tools/generate', signal, 'POST', input),
  search: (query: string, signal: AbortSignal) =>
    hostedRequest<{ matches: QuestionMatch[] }>(`/tools/search?${new URLSearchParams({ q: query })}`, signal),
  explain: (query: string, locale: Locale, signal: AbortSignal, followUp?: TutorFollowUp) =>
    hostedRequest<TutorReply & { matches: QuestionMatch[] }>('/tools/explain', signal, 'POST', { query, locale, followUp }),
  explainPractice: (attemptId: string, questionId: string, locale: Locale, signal: AbortSignal, followUp?: TutorFollowUp) =>
    hostedRequest<TutorReply>(practiceTutorPath(attemptId), signal, 'POST', { questionId, locale, followUp }),
  practiceTutorHistory: (attemptId: string, questionId: string, locale: Locale, signal: AbortSignal) =>
    hostedRequest<{ turns: SavedPracticeTutorTurn[] }>(`${practiceTutorPath(attemptId)}?${new URLSearchParams({ questionId, locale })}`, signal),
  reportPracticeTutor: (attemptId: string, questionId: string, locale: Locale, turnId: string, signal: AbortSignal) =>
    hostedRequest<void>(`${practiceTutorPath(attemptId)}/report`, signal, 'POST', { questionId, locale, turnId, share: true }),
}
