import type { TutorStreamUpdate } from '@/app/http'
import type {
  CatalogVersion, LearningCanvas, LearningHome, LearningLesson, LearningSessionInput, LearningSessionList, LearningSessionPage, LearningSessionSources,
  LearningSessionTurnResult, LearningSpace, LessonMediaMoment, Locale, PersonalCanvasSummary, PersonalSource, PersonalSpace,
  PersonalSpaceSummary, SavedAttempt, StudyMaterialSection, TutorCanvasAction, TutorCanvasChange,
} from '@testready/shared'
import { hostedRequest, hostedStream } from '@/app/http'

const lessonPath = (id: string) => `/learning/lessons/${encodeURIComponent(id)}`

export const learning = {
  home: (signal: AbortSignal) => hostedRequest<LearningHome>('/learning', signal),
  space: (id: string, signal: AbortSignal) => hostedRequest<{ space: LearningSpace }>(`/learning/spaces/${encodeURIComponent(id)}`, signal),
  canvas: (id: string, signal: AbortSignal) =>
    hostedRequest<{ canvas: LearningCanvas }>(`${lessonPath(id)}/canvas`, signal),
  saveCanvas: (id: string, canvas: LearningCanvas, signal: AbortSignal) =>
    hostedRequest<{ canvas: LearningCanvas }>(`${lessonPath(id)}/canvas`, signal, 'PUT', canvas),
  changeTutorOutput: (id: string, output: string, action: TutorCanvasAction, revision: number | null, change: TutorCanvasChange, signal: AbortSignal) =>
    hostedRequest<{ canvas: LearningCanvas }>(`${lessonPath(id)}/canvas/tutor/${output}/${action}`,
      signal, change ? ('item' in change ? 'PATCH' : 'PUT') : 'DELETE', { revision, ...(change && !('keep' in change) && change) }),

  lesson: (id: string, signal: AbortSignal) => hostedRequest<{ lesson: LearningLesson }>(lessonPath(id), signal),
  progress: (id: string, revision: number, completed: boolean, signal: AbortSignal) =>
    hostedRequest<void>(`${lessonPath(id)}/progress`, signal, 'PUT', { revision, completed }),
  media: (id: string, media: string, revision: number) => `/api/v1${lessonPath(id)}/media/${encodeURIComponent(media)}?revision=${revision}`,
  transcribe: (id: string, locale: Locale, audio: Blob, signal: AbortSignal) =>
    hostedRequest<{ text: string }>(`${lessonPath(id)}/transcribe?locale=${encodeURIComponent(locale)}`, signal, 'POST', audio),
  /** Starts the practice set linked to a lesson. */
  startPractice: (id: string, set: CatalogVersion, signal: AbortSignal) => hostedRequest<{ attempt: SavedAttempt }>(
    `/practice/attempts/${encodeURIComponent(id)}`, signal, 'PUT', { slug: set.slug, version: set.version },
  ),
}

export type LearningSessionSpace = { kind: 'guided' | 'personal'; id: string }

/** A question to a chat. The first question of a new chat carries the chat's details in `session` and creates it. */
export interface LearningSessionSubmission extends Partial<LearningSessionSources> {
  question: string
  previous: number
  submissionId: string
  locale: Locale
  session?: LearningSessionInput
  image?: string
  /** The board selection of a chat about a lesson or board, possibly empty. */
  items?: string[]
  media?: LessonMediaMoment
}

const sessionsRoot = (space: LearningSessionSpace) => `/learning${space.kind === 'personal' ? '/personal' : ''}/spaces/${encodeURIComponent(space.id)}/sessions`
const sessionPath = (space: LearningSessionSpace, id: string) => `${sessionsRoot(space)}/${encodeURIComponent(id)}`

export const learningSessions = {
  list(space: LearningSessionSpace, signal: AbortSignal, anchor?: string, after?: string) {
    const query = new URLSearchParams()
    if (anchor) query.set('anchor', anchor)
    if (after) query.set('after', after)
    return hostedRequest<LearningSessionList>(`${sessionsRoot(space)}?${query}`, signal)
  },
  open: (space: LearningSessionSpace, id: string, signal: AbortSignal, before?: number) =>
    hostedRequest<LearningSessionPage>(sessionPath(space, id) + (before === undefined ? '' : `?before=${before}`), signal),
  send: (space: LearningSessionSpace, id: string, input: LearningSessionSubmission, signal: AbortSignal, onText: (event: TutorStreamUpdate) => void) =>
    hostedStream<LearningSessionTurnResult>(sessionPath(space, id) + '/turns', signal, input, onText),
  remove: (space: LearningSessionSpace, id: string, signal: AbortSignal) =>
    hostedRequest<void>(sessionPath(space, id), signal, 'DELETE'),
}

const personalRoot = '/learning/personal'
const spacePath = (id: string) => `${personalRoot}/spaces/${encodeURIComponent(id)}`
const canvasPath = (id: string) => `${personalRoot}/canvases/${encodeURIComponent(id)}`
const sourcePath = (space: string, id: string) => `${spacePath(space)}/sources/${encodeURIComponent(id)}`

export type PersonalCanvasDetails = PersonalCanvasSummary & { spaceId: string; spaceTitle: string }

export const personalLearning = {
  createSpace: (id: string, title: string, signal: AbortSignal) =>
    hostedRequest<{ space: PersonalSpaceSummary }>(spacePath(id), signal, 'PUT', { title }),
  space: (id: string, signal: AbortSignal) => hostedRequest<{ space: PersonalSpace }>(spacePath(id), signal),
  renameSpace: (id: string, title: string, signal: AbortSignal) =>
    hostedRequest<{ space: PersonalSpaceSummary }>(spacePath(id), signal, 'PATCH', { title }),
  removeSpace: (id: string, signal: AbortSignal) => hostedRequest<void>(spacePath(id), signal, 'DELETE'),
  linkTopic: (space: string, topic: string, linked: boolean, signal: AbortSignal) =>
    hostedRequest<void>(`${spacePath(space)}/topics/${encodeURIComponent(topic)}`, signal, linked ? 'PUT' : 'DELETE'),
  addSource: (space: string, id: string, title: string, sections: Pick<StudyMaterialSection, 'locator' | 'text'>[], signal: AbortSignal) =>
    hostedRequest<void>(sourcePath(space, id), signal, 'PUT', { title, sections }),
  removeSource: (space: string, id: string, signal: AbortSignal) => hostedRequest<void>(sourcePath(space, id), signal, 'DELETE'),
  source: (space: string, id: string, signal: AbortSignal) => hostedRequest<{ source: PersonalSource }>(sourcePath(space, id), signal),
  createCanvas: (space: string, id: string, title: string, signal: AbortSignal) =>
    hostedRequest<{ details: PersonalCanvasSummary }>(`${spacePath(space)}/canvases/${encodeURIComponent(id)}`, signal, 'PUT', { title }),
  canvas: (id: string, signal: AbortSignal) => hostedRequest<{ details: PersonalCanvasDetails; canvas: LearningCanvas }>(canvasPath(id), signal),
  removeCanvas: (id: string, signal: AbortSignal) => hostedRequest<void>(canvasPath(id), signal, 'DELETE'),
  transcribe: (id: string, locale: string, audio: Blob, signal: AbortSignal) =>
    hostedRequest<{ text: string }>(`${canvasPath(id)}/transcribe?locale=${encodeURIComponent(locale)}`, signal, 'POST', audio),
  saveCanvas: (id: string, canvas: LearningCanvas, signal: AbortSignal) =>
    hostedRequest<{ canvas: LearningCanvas }>(canvasPath(id), signal, 'PUT', canvas),
  changeTutorOutput: (id: string, output: string, action: TutorCanvasAction, revision: number | null, change: TutorCanvasChange, signal: AbortSignal) =>
    hostedRequest<{ canvas: LearningCanvas }>(`${canvasPath(id)}/tutor/${output}/${action}`, signal, change ? ('item' in change ? 'PATCH' : 'PUT') : 'DELETE', { revision, ...(change && !('keep' in change) && change) }),
  saveDetails: (id: string, details: PersonalCanvasSummary, signal: AbortSignal) =>
    hostedRequest<{ details: PersonalCanvasSummary }>(canvasPath(id), signal, 'PATCH', details),
}
