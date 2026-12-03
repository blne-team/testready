import type { LearningCollection, LearningLesson, LearningCanvas, LearningSpace, LearningStudyMode, PersonalSpaceSummary, Locale, TutorCanvasAction, TutorCanvasChange, TutorFollowUp, TutorReply } from '@exameow/shared'
import { hostedRequest } from './hosted'

export const learning = {
  list: (signal: AbortSignal) => hostedRequest<{ collections: LearningCollection[]; personalSpaces: PersonalSpaceSummary[] }>('/learning', signal),
  space: (id: string, signal: AbortSignal) => hostedRequest<{ space: LearningSpace }>(`/learning/spaces/${encodeURIComponent(id)}`, signal),
  canvas: (id: string, signal: AbortSignal) =>
    hostedRequest<{ canvas: LearningCanvas }>(`/learning/lessons/${encodeURIComponent(id)}/canvas`, signal),
  saveCanvas: (id: string, canvas: LearningCanvas, signal: AbortSignal) =>
    hostedRequest<{ canvas: LearningCanvas }>(`/learning/lessons/${encodeURIComponent(id)}/canvas`, signal, 'PUT', canvas),
  changeTutorOutput: (id: string, output: string, action: TutorCanvasAction, revision: number | null, change: TutorCanvasChange, signal: AbortSignal) =>
    hostedRequest<{ canvas: LearningCanvas }>(`/learning/lessons/${encodeURIComponent(id)}/canvas/tutor/${output}/${action}`,
      signal, change ? ('item' in change ? 'PATCH' : 'PUT') : 'DELETE', { revision, ...change }),
  study: (id: string, mode: LearningStudyMode, query: string, sources: string[], locale: Locale, signal: AbortSignal, followUp?: TutorFollowUp) =>
    hostedRequest<TutorReply>(`/learning/spaces/${encodeURIComponent(id)}/explain`, signal, 'POST', { mode, query, sources, locale, followUp }),
  lesson: (id: string, signal: AbortSignal) => hostedRequest<{ lesson: LearningLesson }>(`/learning/lessons/${encodeURIComponent(id)}`, signal),
  progress: (id: string, revision: number, completed: boolean, signal: AbortSignal) =>
    hostedRequest<void>(`/learning/lessons/${encodeURIComponent(id)}/progress`, signal, 'PUT', { revision, completed }),
  explain: (id: string, query: string, locale: Locale, signal: AbortSignal, followUp?: TutorFollowUp,
    sources?: string[], canvas?: { itemIds: string[] }) =>
    hostedRequest<TutorReply>(`/learning/lessons/${encodeURIComponent(id)}/explain`, signal, 'POST', { query, locale, followUp, sources, canvas }),
}
