import type {
  AuthoredModule, CollectionDetail, DraftLessonPages, LearningDraft, LearningInput, LearningWorkspace, LectureChange, LectureDraft, LectureDraftRead, LectureInput, MaterialSectionPage, ModuleInput,
  PreparedNarration, PublishedLearning, PublishedPart, ReleaseQuestionPage, SetRelease, SyllabusChange, SyllabusOrder, TutorGuideDraft,
} from '@testready/shared'
import { withQuery } from '@/app/http'
import { orgRequest } from '@/app/organization'
import { readWhole } from '@/app/paging'
import { readLesson } from '../lesson/lessonPages'

const kinds = { learning: 'learnings', module: 'modules', lecture: 'lectures' } as const
type Kind = keyof typeof kinds
const at = (kind: Kind, id: string) => `/authoring/${kinds[kind]}/${encodeURIComponent(id)}`
const guide = (learning: string) => `${at('learning', learning)}/guide`

/** A learning, its modules, lectures and teaching guide as those who prepare them read and save them. */
export const authoring = {
  course: (id: string, signal: AbortSignal) => orgRequest<{ collection: CollectionDetail }>(`/collections/${encodeURIComponent(id)}`, signal),
  workspace: async (id: string, signal: AbortSignal) => (await orgRequest<{ workspace: LearningWorkspace }>(at('learning', id), signal)).workspace,
  /** The draft with its lesson read whole, a page of its pages at a time, at one revision (`readLesson`). */
  lecture: async (id: string, signal: AbortSignal): Promise<LectureDraft> => {
    const { read: { lecture: { lesson: header, ...lecture } }, pages, narration } = await readLesson(
      abort => orgRequest<LectureDraftRead>(at('lecture', id), abort),
      (cursor, abort) => orgRequest<DraftLessonPages>(withQuery(`${at('lecture', id)}/lesson`, { cursor }), abort), signal)
    return { ...lecture, lesson: header && { ...header, pages }, narration }
  },
  saveLearning: (id: string, input: LearningInput & { revision: number }, signal: AbortSignal) => orgRequest<{ learning: LearningDraft }>(at('learning', id), signal, 'PUT', input),
  /** Saves a module at the revision it was read at; without one, adds it after the others. */
  saveModule: (id: string, input: ModuleInput & { learningId: string; revision: number | null }, signal: AbortSignal) => orgRequest<{ module: AuthoredModule }>(at('module', id), signal, 'PUT', input),
  /** Saves a lecture's details at the revision they were read at, or adds the lecture at the end of a module. */
  saveLecture: (id: string, input: LectureInput & { learningId: string } & ({ moduleId: string; revision: null } | { revision: number }), signal: AbortSignal) =>
    orgRequest<LectureChange>(at('lecture', id), signal, 'PUT', input),
  saveGuide: (learning: string, input: { instructions: string; revision: number | null }, signal: AbortSignal) => orgRequest<{ guide: TutorGuideDraft }>(guide(learning), signal, 'PUT', input),
  arrange: (learning: string, order: SyllabusOrder, signal: AbortSignal) => orgRequest<SyllabusChange>(`${at('learning', learning)}/syllabus`, signal, 'PUT', order),
  publish: (learning: string, items: PublishedPart[], signal: AbortSignal) => orgRequest<PublishedLearning>(`${at('learning', learning)}/publication`, signal, 'PUT', { items }),
  /** Takes a part back from learners; the guide is named by its learning. */
  withdraw: (kind: PublishedPart['kind'], id: string, signal: AbortSignal) => orgRequest<PublishedLearning>(`${kind === 'guide' ? guide(id) : at(kind, id)}/publication`, signal, 'DELETE'),
  remove: (kind: Kind, id: string, signal: AbortSignal) => orgRequest<void>(at(kind, id), signal, 'DELETE'),
  /** Has one round of the narration a lesson lacks spoken; the answer says how much is left. */
  prepareNarration: (lecture: string, signal: AbortSignal) => orgRequest<PreparedNarration>(`${at('lecture', lecture)}/narration`, signal, 'POST'),
  /** Every question of a release of a practice set in the learning's course. */
  questions: async (learning: string, { setId, version }: SetRelease, signal: AbortSignal) => (await readWhole((cursor, abort) =>
    orgRequest<ReleaseQuestionPage>(withQuery(`${at('learning', learning)}/questions`, { set: setId, version, cursor }), abort), page => ({ rows: page.items }), signal)).rows,
  /** Every section of a published material of the learning's course, at its published revision. */
  sections: async (learning: string, material: { id: string; revision: number }, signal: AbortSignal) => (await readWhole((cursor, abort) =>
    orgRequest<MaterialSectionPage>(withQuery(`${at('learning', learning)}/materials/${encodeURIComponent(material.id)}/revisions/${material.revision}/sections`, { cursor }), abort), page => ({ rows: page.items }), signal)).rows,
}
