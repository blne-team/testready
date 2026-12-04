import type { LearningCollection, LearningLesson, LearningCanvas, LearningSpace, PersonalSpaceSummary, Locale, TutorCanvasAction, TutorCanvasChange } from '@exameow/shared'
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

  lesson: (id: string, signal: AbortSignal) => hostedRequest<{ lesson: LearningLesson }>(`/learning/lessons/${encodeURIComponent(id)}`, signal),
  progress: (id: string, revision: number, completed: boolean, signal: AbortSignal) =>
    hostedRequest<void>(`/learning/lessons/${encodeURIComponent(id)}/progress`, signal, 'PUT', { revision, completed }),
  media: (id: string, media: string, revision: number) => `/api/v1/learning/lessons/${encodeURIComponent(id)}/media/${encodeURIComponent(media)}?revision=${revision}`,
  transcribe: (id: string, locale: Locale, audio: Blob, signal: AbortSignal) =>
    hostedRequest<{ text: string }>(`/learning/lessons/${encodeURIComponent(id)}/transcribe?locale=${encodeURIComponent(locale)}`, signal, 'POST', audio),
}
