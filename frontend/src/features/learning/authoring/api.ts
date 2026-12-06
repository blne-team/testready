import { apiUrl, hostedRequest } from '@/app/http'
import type {
  AuthoredLectureMedia, AuthoredModule, CanvasItem, CatalogVersion, LearningCanvas, LearningDraft, LearningInput,
  LearningPlanRequest, LearningWorkspace, LectureChange, LectureDeck, LectureDraft, LectureDraftResult, LectureSave, LectureInput, LectureStatusChange, PreparedNarration, SyllabusOrder, SyllabusChange, Locale, ManagedLearning, ModuleInput, TutorGuideDraft,
} from '@testready/shared'
import { lectureNarrationPath } from '../api'

type Action = 'publish' | 'withdraw'
type Entity = 'learnings' | 'modules' | 'lectures'
const path = (entity: Entity, id: string) => `/learning/authoring/${entity}/${encodeURIComponent(id)}`
const lectureImage = (id: string, image: string) => `${path('lectures', id)}/images/${encodeURIComponent(image)}`
export const draftLectureImage = (id: string, image: string) => apiUrl(lectureImage(id, image))
/** A published material's document as the authors of `learningId` see it while editing its lectures. */
export const authoringDocument = (learningId: string, { materialId, revision }: { materialId: string; revision: number }) =>
  apiUrl(`${path('learnings', learningId)}/documents/${encodeURIComponent(materialId)}/${revision}`)
export const draftLectureMedia = (id: string, media: string) => apiUrl(`${path('lectures', id)}/media/${encodeURIComponent(media)}`)

const guide = (id: string) => `${path('learnings', id)}/guide`

export const authoring = {
  workspace: (id: string, signal: AbortSignal) =>
    hostedRequest<{ workspace: LearningWorkspace }>(path('learnings', id), signal),
  collectionLearnings: (id: string, signal: AbortSignal) =>
    hostedRequest<{ learnings: ManagedLearning[] }>(`/learning/authoring/collections/${encodeURIComponent(id)}/learnings`, signal),
  saveLearning: (id: string, input: LearningInput & ({ collectionId: string; owned: boolean; revision: null } | { revision: number }), signal: AbortSignal) =>
    hostedRequest<{ learning: LearningDraft }>(path('learnings', id), signal, 'PUT', input),
  orderSyllabus: (id: string, order: SyllabusOrder, signal: AbortSignal) =>
    hostedRequest<SyllabusChange>(`${path('learnings', id)}/syllabus`, signal, 'PUT', order),
  learningStatus: (id: string, revision: number, action: Action, signal: AbortSignal) =>
    hostedRequest<{ learning: LearningDraft }>(path('learnings', id), signal, 'PATCH', { revision, action }),
  saveModule: (id: string, input: ModuleInput & { learningId: string; revision: number | null }, signal: AbortSignal) =>
    hostedRequest<{ module: AuthoredModule }>(path('modules', id), signal, 'PUT', input),
  moduleStatus: (id: string, revision: number, action: Action, signal: AbortSignal) =>
    hostedRequest<{ module: AuthoredModule }>(path('modules', id), signal, 'PATCH', { revision, action }),
  lecture: (id: string, signal: AbortSignal) =>
    hostedRequest<{ lecture: LectureDraft }>(path('lectures', id), signal),
  saveLecture: (id: string, input: { learningId: string } & ((LectureInput & { moduleId: string; revision: null }) | (LectureSave & { revision: number })), signal: AbortSignal) =>
    hostedRequest<LectureChange>(path('lectures', id), signal, 'PUT', input),
  lectureStatus: (id: string, revision: number, action: Action, signal: AbortSignal) =>
    hostedRequest<LectureStatusChange>(path('lectures', id), signal, 'PATCH', { revision, action }),
  saveDeck: (id: string, revision: number, deck: LectureDeck, signal: AbortSignal) =>
    hostedRequest<{ lecture: LectureDraft }>(`${path('lectures', id)}/deck`, signal, 'PUT', { revision, deck }),
  prepareNarration: (id: string, signal: AbortSignal) =>
    hostedRequest<PreparedNarration>(lectureNarrationPath(id), signal, 'POST'),
  generateImage: (id: string, prompt: string, signal: AbortSignal) =>
    hostedRequest<{ id: string }>(`${path('lectures', id)}/images`, signal, 'POST', { prompt }),
  draftLecture: (id: string, instructions: string, revision: number, signal: AbortSignal) =>
    hostedRequest<LectureDraftResult>(`${path('lectures', id)}/draft`, signal, 'POST', { instructions, revision }),
  saveCanvas: (id: string, revision: number, items: CanvasItem[], signal: AbortSignal) =>
    hostedRequest<{ canvas: LearningCanvas }>(`${path('lectures', id)}/canvas`, signal, 'PUT', { revision, items }),
  remove: (entity: Entity, id: string, signal: AbortSignal) =>
    hostedRequest<void>(path(entity, id), signal, 'DELETE'),
  uploadImage: (id: string, image: string, file: Blob, signal: AbortSignal) =>
    hostedRequest<void>(lectureImage(id, image), signal, 'PUT', file),
  uploadMedia: (id: string, revision: number, duration: number, file: Blob, signal: AbortSignal) =>
    hostedRequest<{ lecture: AuthoredLectureMedia }>(`${path('lectures', id)}/media?revision=${revision}&duration=${duration}`, signal, 'PUT', file),
  removeMedia: (id: string, revision: number, signal: AbortSignal) =>
    hostedRequest<{ lecture: AuthoredLectureMedia }>(`${path('lectures', id)}/media?revision=${revision}`, signal, 'DELETE'),
  saveGuide: (id: string, instructions: string, revision: number | null, signal: AbortSignal) =>
    hostedRequest<{ guide: TutorGuideDraft }>(guide(id), signal, 'PUT', { instructions, revision }),
  guideStatus: (id: string, revision: number, action: Action, signal: AbortSignal) =>
    hostedRequest<{ guide: TutorGuideDraft }>(guide(id), signal, 'PATCH', { revision, action }),
  previewGuide: (id: string, instructions: string, question: string, locale: Locale, signal: AbortSignal) =>
    hostedRequest<{ explanation: string }>(`${guide(id)}/preview`, signal, 'POST', { instructions, question, locale }),
  questions: (id: string, { slug, version }: CatalogVersion, signal: AbortSignal) =>
    hostedRequest<{ questions: { id: string; stem: string }[] }>(`${path('learnings', id)}/questions?${new URLSearchParams({ slug, version: String(version) })}`, signal),
  plan: (id: string, input: LearningPlanRequest, signal: AbortSignal) =>
    hostedRequest<{ workspace: LearningWorkspace; gaps: string[] }>(`${path('learnings', id)}/plan`, signal, 'POST', input),
}
