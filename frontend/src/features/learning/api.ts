import type { SlideLocation } from './canvas/slide-decks'
import type { TutorStreamUpdate } from '@/app/http'
import type {
  LearnerMaterial, LearnerMaterialSummary, LearningBoard, LearningBoardSummary, LearningCanvas, LearningHome,
  LearningLecture, LearningOverview, LearningSessionInput, LearningSessionList, LearningSessionPage,
  LearningSessionSources, LearningSessionTurnResult, RecordingMoment, Locale, QuizResult, StudyMaterialSection,
} from '@testready/shared'
import { apiUrl, hostedRequest, hostedStream } from '@/app/http'
import type { CanvasConnection } from './useLearningCanvas'

const learningPath = (id: string) => `/learning/learnings/${encodeURIComponent(id)}`
const lecturePath = (learningId: string, id: string) => `${learningPath(learningId)}/lectures/${encodeURIComponent(id)}`
const boardPath = (learningId: string, id: string) => `${learningPath(learningId)}/boards/${encodeURIComponent(id)}`
const materialPath = (id: string, materialId: string) => `${learningPath(id)}/materials/${encodeURIComponent(materialId)}`

/** One access-checked URL serves a lecture's draft images to its authors and its published images to learners. */
export const lectureSlideImage = (lecture: string, image: string) =>
  apiUrl(`/learning/authoring/lectures/${encodeURIComponent(lecture)}/images/${encodeURIComponent(image)}`)

export const lectureNarrationPath = (lecture: string) => `/learning/authoring/lectures/${encodeURIComponent(lecture)}/narration`
export const lectureNarrationClip = (lecture: string, clip: string) =>
  apiUrl(`${lectureNarrationPath(lecture)}/${encodeURIComponent(clip)}`)

export const learning = {
  home: (signal: AbortSignal) => hostedRequest<LearningHome>('/learning', signal),
  overview: (id: string, signal: AbortSignal) => hostedRequest<{ learning: LearningOverview }>(learningPath(id), signal),
  lecture: (learningId: string, id: string, signal: AbortSignal) => hostedRequest<{ lecture: LearningLecture; canvas: LearningCanvas }>(lecturePath(learningId, id), signal),
  answerQuiz: (learningId: string, id: string, slideId: string, selected: string, signal: AbortSignal) =>
    hostedRequest<{ result: QuizResult }>(`${lecturePath(learningId, id)}/quizzes/${encodeURIComponent(slideId)}`, signal, 'PUT', { selected }),
  progress: (learningId: string, id: string, revision: number, completed: boolean, signal: AbortSignal) =>
    hostedRequest<void>(`${lecturePath(learningId, id)}/progress`, signal, 'PUT', { revision, completed }),
  media: (learningId: string, id: string, media: string, revision: number) =>
    apiUrl(`${lecturePath(learningId, id)}/media/${encodeURIComponent(media)}?revision=${revision}`),
  document: ({ materialId, revision }: Omit<SlideLocation, 'page'>) => apiUrl(`/learning/documents/${encodeURIComponent(materialId)}/${revision}`),
  createBoard: (id: string, board: string, title: string, signal: AbortSignal) =>
    hostedRequest<{ board: LearningBoardSummary }>(boardPath(id, board), signal, 'PUT', { title }),
  mistakeBoard: (learningId: string, boardId: string, attemptId: string, title: string, signal: AbortSignal) =>
    hostedRequest<{ board: LearningBoardSummary }>(`${boardPath(learningId, boardId)}/mistakes/${encodeURIComponent(attemptId)}`, signal, 'PUT', { title }),
  board: (learningId: string, id: string, signal: AbortSignal) => hostedRequest<{ details: LearningBoard; canvas: LearningCanvas }>(boardPath(learningId, id), signal),
  saveBoard: (learningId: string, id: string, { title, goal, detailsRevision }: LearningBoardSummary, signal: AbortSignal) =>
    hostedRequest<{ board: LearningBoardSummary }>(boardPath(learningId, id), signal, 'PATCH', { title, goal, detailsRevision }),
  removeBoard: (learningId: string, id: string, signal: AbortSignal) => hostedRequest<void>(boardPath(learningId, id), signal, 'DELETE'),
  addMaterial: (id: string, materialId: string, title: string, sections: Pick<StudyMaterialSection, 'locator' | 'text'>[], signal: AbortSignal) =>
    hostedRequest<{ material: LearnerMaterialSummary }>(materialPath(id, materialId), signal, 'PUT', { title, sections }),
  material: (id: string, materialId: string, signal: AbortSignal) => hostedRequest<{ material: LearnerMaterial }>(materialPath(id, materialId), signal),
  removeMaterial: (id: string, materialId: string, signal: AbortSignal) => hostedRequest<void>(materialPath(id, materialId), signal, 'DELETE'),
}

export function studyCanvas(kind: 'lecture' | 'board', learningId: string, id: string, initial: LearningCanvas) {
  const base = kind === 'lecture' ? lecturePath(learningId, id) : boardPath(learningId, id)
  const path = `${base}/canvas`
  return {
    initial,
    load: signal => hostedRequest<{ canvas: LearningCanvas }>(path, signal),
    save: ({ revision, items }, signal) => hostedRequest<{ canvas: LearningCanvas }>(path, signal, 'PUT', { revision, items }),
    removeTutorItems: (ids, revision, signal) =>
      hostedRequest<{ canvas: LearningCanvas }>(`${path}/tutor`, signal, 'DELETE', { revision, remove: ids }),
    changeTutorOutput: (output, action, revision, change, signal) => {
      const method = !change ? 'DELETE' : 'item' in change ? 'PATCH' : 'PUT'
      return hostedRequest<{ canvas: LearningCanvas }>(
        `${path}/tutor/${encodeURIComponent(output)}/${action}`, signal, method, { revision, ...(change && !('keep' in change) && change) },
      )
    },
    imageUrl: image => apiUrl(`${path}/images/${encodeURIComponent(image)}`),
    documentUrl: learning.document,
    uploadImage: (image, blob, signal) => hostedRequest<void>(`${path}/images/${encodeURIComponent(image)}`, signal, 'PUT', blob),
    transcribe: (locale: Locale, audio: Blob, signal: AbortSignal) =>
      hostedRequest<{ text: string }>(`${base}/transcribe?locale=${encodeURIComponent(locale)}`, signal, 'POST', audio),
  } satisfies CanvasConnection & { transcribe: (locale: Locale, audio: Blob, signal: AbortSignal) => Promise<{ text: string }> }
}

export interface LearningSessionSubmission extends Partial<LearningSessionSources> {
  question: string
  previous: number
  submissionId: string
  locale: Locale
  session?: LearningSessionInput
  image?: string
  items?: string[]
  media?: RecordingMoment
  slide?: SlideLocation
}

const sessionsRoot = (id: string) => `${learningPath(id)}/sessions`
const sessionPath = (learningId: string, id: string) => `${sessionsRoot(learningId)}/${encodeURIComponent(id)}`

export const learningSessions = {
  list: (id: string, cursor: string | undefined, signal: AbortSignal) =>
    hostedRequest<LearningSessionList>(sessionsRoot(id) + (cursor ? `?cursor=${encodeURIComponent(cursor)}` : ''), signal),
  open: (learningId: string, id: string, signal: AbortSignal, before?: number) =>
    hostedRequest<LearningSessionPage>(sessionPath(learningId, id) + (before === undefined ? '' : `?before=${before}`), signal),
  send: (learningId: string, id: string, input: LearningSessionSubmission, signal: AbortSignal, onText: (event: TutorStreamUpdate) => void) =>
    hostedStream<LearningSessionTurnResult>(sessionPath(learningId, id) + '/turns', signal, input, onText),
  remove: (learningId: string, id: string, signal: AbortSignal) =>
    hostedRequest<void>(sessionPath(learningId, id), signal, 'DELETE'),
}
