import type { CollectionDetail, CollectionList, ExamSummary, ItemPage, LearningDraft, ManagedLearning, ManagedMaterial, PracticeSetSummary } from '@testready/shared'
import { newId } from '@testready/shared'
import { withQuery } from '@/app/http'
import { orgRequest } from '@/app/organization'

/** What one says of a course. */
export interface CourseAbout { title: string; summary: string; subjectId: string | null }

const at = (id: string) => `/collections/${encodeURIComponent(id)}`
const inCourse = <T>(kind: string) => (course: string) => (cursor: string | null, signal: AbortSignal) => orgRequest<ItemPage<T>>(withQuery(`${at(course)}/${kind}`, { cursor }), signal)
type Saved = Promise<{ collection: { id: string } }>

/** The courses someone prepares, and what is in each. */
export const teachApi = {
  courses: (cursor: string | null, signal: AbortSignal) => orgRequest<CollectionList>(withQuery('/collections', { cursor }), signal),
  course: (id: string, signal: AbortSignal) => orgRequest<{ collection: CollectionDetail }>(at(id), signal),
  create: (about: CourseAbout, signal: AbortSignal): Saved => orgRequest('/collections', signal, 'POST', about),
  describe: (id: string, about: CourseAbout, revision: number, signal: AbortSignal): Saved => orgRequest(at(id), signal, 'PUT', { ...about, revision }),
  open: (id: string, open: boolean, signal: AbortSignal): Saved => orgRequest(`${at(id)}/publication`, signal, open ? 'PUT' : 'DELETE'),
  remove: (id: string, signal: AbortSignal) => orgRequest<void>(at(id), signal, 'DELETE'),
  learnings: inCourse<ManagedLearning>('learnings'), sets: inCourse<PracticeSetSummary>('practice-sets'), exams: inCourse<ExamSummary>('exams'), materials: inCourse<ManagedMaterial>('materials'),
  addLearning: (course: string, title: string, signal: AbortSignal) =>
    orgRequest<{ learning: LearningDraft }>(`/authoring/learnings/${newId()}`, signal, 'PUT', { title, description: '', references: [], collectionId: course, owned: false, revision: null }),
  addSet: (course: string, title: string, signal: AbortSignal) =>
    orgRequest<{ practiceSet: PracticeSetSummary }>(`/practice-sets/${newId()}`, signal, 'PUT', { collectionId: course, title, examOnly: false, revision: null, questions: [], moved: [], removed: [] }),
}
