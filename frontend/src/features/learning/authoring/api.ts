import { hostedRequest, putStoredFile, withQuery } from '@/app/http'
import { readWhole } from '@/app/paging'
import type {
  AuthoredModule, CatalogVersion, DraftLessonPages, LearningDraft, LearningInput, LearningWorkspace, LectureChange, LectureDraft, LectureDraftRead,
  LectureInput, LectureStatusChange, LessonChange, PreparedNarration, SyllabusOrder, SyllabusChange,
  MaterialSectionPage, ModuleInput, ReleaseQuestionPage, TutorGuideDraft,
} from '@testready/shared'
import { lectureNarrationPath } from '../api'
import { readLesson } from '../lesson/lessonPages'
import type { LessonSave } from './lessonSaves'

type Action = 'publish' | 'withdraw'
type Entity = 'learnings' | 'modules' | 'lectures'
const path = (entity: Entity, id: string) => `/learning/authoring/${entity}/${encodeURIComponent(id)}`
const lectureMediaPath = (id: string, media: string) => `${path('lectures', id)}/media/${encodeURIComponent(media)}`

const guide = (id: string) => `${path('learnings', id)}/guide`

export const authoring = {
  workspace: (id: string, signal: AbortSignal) =>
    hostedRequest<{ workspace: LearningWorkspace }>(path('learnings', id), signal),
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
  /**
   * The lecture draft with its lesson read whole: the lesson's pages a page of them at a time, read again from the lecture
   * when the draft changes meanwhile (`readLesson`).
   */
  lecture: async (id: string, signal: AbortSignal): Promise<LectureDraft> => {
    const { read: { lecture: { lesson: header, ...lecture } }, pages, narration } = await readLesson(
      abort => hostedRequest<LectureDraftRead>(path('lectures', id), abort),
      (cursor, abort) => hostedRequest<DraftLessonPages>(withQuery(`${path('lectures', id)}/lesson`, { cursor }), abort), signal)
    return { ...lecture, lesson: header && { ...header, pages }, narration }
  },
  saveLecture: (id: string, input: { learningId: string } & (LectureInput & ({ moduleId: string; revision: null } | { revision: number })), signal: AbortSignal) =>
    hostedRequest<LectureChange>(path('lectures', id), signal, 'PUT', input),
  lectureStatus: (id: string, revision: number, action: Action, signal: AbortSignal) =>
    hostedRequest<LectureStatusChange>(path('lectures', id), signal, 'PATCH', { revision, action }),
  saveLesson: (id: string, save: LessonSave & { revision: number }, signal: AbortSignal) =>
    hostedRequest<LessonChange>(`${path('lectures', id)}/lesson`, signal, 'PUT', save),
  prepareNarration: (id: string, signal: AbortSignal) =>
    hostedRequest<PreparedNarration>(lectureNarrationPath(id), signal, 'POST'),
  remove: (entity: Entity, id: string, signal: AbortSignal) =>
    hostedRequest<void>(path(entity, id), signal, 'DELETE'),
  /** Stores a lecture file, an image or an animation, under `media`: its type says which (`lessonMediaKind`). */
  uploadMedia: (id: string, media: string, file: Blob, signal: AbortSignal) =>
    putStoredFile<void>(lectureMediaPath(id, media), file, signal),
  saveGuide: (id: string, instructions: string, revision: number | null, signal: AbortSignal) =>
    hostedRequest<{ guide: TutorGuideDraft }>(guide(id), signal, 'PUT', { instructions, revision }),
  guideStatus: (id: string, revision: number, action: Action, signal: AbortSignal) =>
    hostedRequest<{ guide: TutorGuideDraft }>(guide(id), signal, 'PATCH', { revision, action }),
  /** Every question of a practice set release in the learning's collection, read page by page. */
  questions: async (id: string, { slug, version }: CatalogVersion, signal: AbortSignal) => (await readWhole((cursor, abort) =>
    hostedRequest<ReleaseQuestionPage>(withQuery(`${path('learnings', id)}/questions`, { slug, version, cursor }), abort),
  page => ({ rows: page.questions }), signal)).rows,
  /** Every section of a published material of the learning's collection at `revision`, read page by page, for citing one. */
  materialSections: async (id: string, materialId: string, revision: number, signal: AbortSignal) => {
    const sectionsPath = `${path('learnings', id)}/materials/${encodeURIComponent(materialId)}/revisions/${revision}/sections`
    return (await readWhole((cursor, abort) => hostedRequest<MaterialSectionPage>(withQuery(sectionsPath, { cursor }), abort),
      page => ({ rows: page.sections }), signal)).rows
  },
}
