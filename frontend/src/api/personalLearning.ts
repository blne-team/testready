import type {
  LearningCanvas, LessonReference, Locale, PersonalCanvasSummary, PersonalSpace, PersonalSpaceSummary, PersonalTutorTurn, StudyMaterialSection, TutorCanvasAction, TutorCanvasChange,
} from '@exameow/shared'
import { hostedRequest } from './hosted'

const root = '/learning/personal'
const spacePath = (id: string) => `${root}/spaces/${encodeURIComponent(id)}`
const canvasPath = (id: string) => `${root}/canvases/${encodeURIComponent(id)}`
const sourcePath = (space: string, id: string) => `${spacePath(space)}/sources/${encodeURIComponent(id)}`

export interface CuratedReference extends LessonReference {
  title: string
  edition: string
  locator: string
}
export type PersonalCanvasDetails = PersonalCanvasSummary & { spaceId: string; spaceTitle: string }
export interface PersonalConversationInput {
  question: string
  locale: Locale
  previous: number
  privateSources: string[]
  curatedSources: string[]
  items: string[]
}

export const curatedSourceKey = (source: LessonReference) => `${source.materialId}:${source.sectionId}`
export const personalSpaceRoute = (id: string) => ({ name: 'learning-personal-space', params: { personalSpaceId: id } })
export const personalCanvasRoute = (space: string, id: string) => ({ name: 'learning-personal-canvas', params: { personalSpaceId: space, personalCanvasId: id } })

export const personalLearning = {
  createSpace: (id: string, title: string, signal: AbortSignal) =>
    hostedRequest<{ space: PersonalSpaceSummary }>(spacePath(id), signal, 'PUT', { title }),
  space: (id: string, signal: AbortSignal) => hostedRequest<{ space: PersonalSpace; references: CuratedReference[] }>(spacePath(id), signal),
  linkTopic: (space: string, topic: string, linked: boolean, signal: AbortSignal) =>
    hostedRequest<void>(`${spacePath(space)}/topics/${encodeURIComponent(topic)}`, signal, linked ? 'PUT' : 'DELETE'),
  addSource: (space: string, id: string, title: string, sections: Pick<StudyMaterialSection, 'locator' | 'text'>[], signal: AbortSignal) =>
    hostedRequest<void>(sourcePath(space, id), signal, 'PUT', { title, sections }),
  removeSource: (space: string, id: string, signal: AbortSignal) => hostedRequest<void>(sourcePath(space, id), signal, 'DELETE'),
  sourceUrl: (space: string, id: string, section: number) => `/api/v1${sourcePath(space, id)}/sections/${section}`,
  createCanvas: (space: string, id: string, title: string, signal: AbortSignal) =>
    hostedRequest<{ details: PersonalCanvasSummary }>(`${spacePath(space)}/canvases/${encodeURIComponent(id)}`, signal, 'PUT', { title }),
  canvas: (id: string, signal: AbortSignal) => hostedRequest<{ details: PersonalCanvasDetails; canvas: LearningCanvas }>(canvasPath(id), signal),
  saveCanvas: (id: string, canvas: LearningCanvas, signal: AbortSignal) =>
    hostedRequest<{ canvas: LearningCanvas }>(canvasPath(id), signal, 'PUT', canvas),
  changeTutorOutput: (id: string, output: string, action: TutorCanvasAction, revision: number | null, change: TutorCanvasChange, signal: AbortSignal) =>
    hostedRequest<{ canvas: LearningCanvas }>(`${canvasPath(id)}/tutor/${output}/${action}`, signal, change ? ('item' in change ? 'PATCH' : 'PUT') : 'DELETE', { revision, ...change }),
  saveDetails: (id: string, details: PersonalCanvasSummary, signal: AbortSignal) =>
    hostedRequest<{ details: PersonalCanvasSummary }>(canvasPath(id), signal, 'PATCH', details),
  conversation: (id: string, signal: AbortSignal, before?: number) => hostedRequest<{ turns: PersonalTutorTurn[]; before?: number }>(
    `${canvasPath(id)}/conversation${before === undefined ? '' : `?before=${before}`}`, signal),
  ask: (id: string, input: PersonalConversationInput, signal: AbortSignal) =>
    hostedRequest<{ turn: PersonalTutorTurn }>(`${canvasPath(id)}/conversation`, signal, 'POST', input),
}
