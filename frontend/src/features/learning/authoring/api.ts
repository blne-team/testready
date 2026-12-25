import type {
  AuthoredModule, DraftLessonPages, LearningDraft, LearningInput, LearningWorkspace, LectureChange, LectureDraft, LectureDraftRead, LectureInput, MaterialSectionPage, ModuleInput,
  PreparedNarration, PublishedLearning, PublishedPart, ReleaseQuestionPage, SetRelease, SyllabusChange, SyllabusOrder, TutorGuideDraft,
} from '@testready/shared'
import { about, whole } from '@/app/requests/data'
import { withQuery } from '@/app/requests/http'
import { orgRead } from '@/app/access/organization'
import { readLesson } from '@/lesson/player/lessonPages'

const teaching = about('teaching')
const kinds = { learning: 'learnings', module: 'modules', lecture: 'lectures' } as const
type Kind = keyof typeof kinds
const at = (kind: Kind, id: string) => `/authoring/${kinds[kind]}/${encodeURIComponent(id)}`
const guide = (learning: string) => `${at('learning', learning)}/guide`

/** A learning, its modules, lectures and teaching guide as those who prepare them read and save them. */
export const authoring = {
  workspace: (id: string) => teaching.one(at('learning', id), async signal => (await orgRead<{ workspace: LearningWorkspace }>(at('learning', id), signal)).workspace),
  /** The draft with its lesson read whole, a page of its pages at a time, at one revision (`readLesson`). */
  lecture: (id: string) => teaching.one(at('lecture', id), async (signal): Promise<LectureDraft> => {
    const { read: { lecture: { lesson: header, ...lecture } }, pages, narration } = await readLesson(
      abort => orgRead<LectureDraftRead>(at('lecture', id), abort),
      (cursor, abort) => orgRead<DraftLessonPages>(withQuery(`${at('lecture', id)}/lesson`, { cursor }), abort), signal)
    return { ...lecture, lesson: header && { ...header, pages }, narration }
  }),
  saveLearning: (id: string, input: LearningInput & { revision: number }, signal: AbortSignal) => teaching.send<{ learning: LearningDraft }>(at('learning', id), signal, 'PUT', input),
  /** Saves a module at the revision it was read at; without one, adds it after the others. */
  saveModule: (id: string, input: ModuleInput & { learningId: string; revision: number | null }, signal: AbortSignal) => teaching.send<{ module: AuthoredModule }>(at('module', id), signal, 'PUT', input),
  /** Saves a lecture's details at the revision they were read at, or adds the lecture at the end of a module. */
  saveLecture: (id: string, input: LectureInput & { learningId: string } & ({ moduleId: string; revision: null } | { revision: number }), signal: AbortSignal) =>
    teaching.send<LectureChange>(at('lecture', id), signal, 'PUT', input),
  saveGuide: (learning: string, input: { instructions: string; revision: number | null }, signal: AbortSignal) => teaching.send<{ guide: TutorGuideDraft }>(guide(learning), signal, 'PUT', input),
  arrange: (learning: string, order: SyllabusOrder, signal: AbortSignal) => teaching.send<SyllabusChange>(`${at('learning', learning)}/syllabus`, signal, 'PUT', order),
  publish: (learning: string, items: PublishedPart[], signal: AbortSignal) => teaching.send<PublishedLearning>(`${at('learning', learning)}/publication`, signal, 'PUT', { items }),
  /** Takes a part back from learners; the guide is named by its learning. */
  withdraw: (kind: PublishedPart['kind'], id: string, signal: AbortSignal) => teaching.send<PublishedLearning>(`${kind === 'guide' ? guide(id) : at(kind, id)}/publication`, signal, 'DELETE'),
  remove: (kind: Kind, id: string, signal: AbortSignal) => teaching.send<void>(at(kind, id), signal, 'DELETE'),
  /** Has one round of the narration a lesson lacks spoken; the answer says how much is left. */
  prepareNarration: (lecture: string, signal: AbortSignal) => teaching.send<PreparedNarration>(`${at('lecture', lecture)}/narration`, signal, 'POST'),
  /** Every question of a release of a practice set in the learning's course. */
  questions: (learning: string, { setId, version }: SetRelease) => whole(teaching.list<ReleaseQuestionPage['items'][number]>(`${at('learning', learning)}/questions`, { set: setId, version })),
  /** Every section of a published material of the learning's course, at its published revision. */
  sections: (learning: string, { id, revision }: { id: string; revision: number }) =>
    whole(teaching.list<MaterialSectionPage['items'][number]>(`${at('learning', learning)}/materials/${encodeURIComponent(id)}/revisions/${revision}/sections`)),
}
