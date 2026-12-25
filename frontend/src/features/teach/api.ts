import type { CollectionDetail, ExamSummary, LearningDraft, ManagedLearning, ManagedMaterial, PracticeSetSummary } from '@testready/shared'
import { newId } from '@testready/shared'
import { about } from '@/app/requests/data'

/** What one says of a course. */
export interface CourseAbout { title: string; summary: string; subjectId: string | null }

const teaching = about('teaching')
const at = (id: string) => `/collections/${encodeURIComponent(id)}`
const inCourse = <Row>(kind: string) => (course: string) => teaching.list<Row>(`${at(course)}/${kind}`)
type Saved = Promise<{ collection: CollectionDetail }>

/** What there is in a course someone prepares, and what they do with the course (`preparedCourse`). */
export const teachApi = {
  create: (about: CourseAbout, signal: AbortSignal): Saved => teaching.send('/collections', signal, 'POST', about),
  describe: (id: string, about: CourseAbout, revision: number, signal: AbortSignal): Saved => teaching.send(at(id), signal, 'PUT', { ...about, revision }),
  open: (id: string, open: boolean, signal: AbortSignal): Saved => teaching.send(`${at(id)}/publication`, signal, open ? 'PUT' : 'DELETE'),
  remove: (id: string, signal: AbortSignal) => teaching.send<void>(at(id), signal, 'DELETE'),
  learnings: inCourse<ManagedLearning>('learnings'), sets: inCourse<PracticeSetSummary>('practice-sets'), exams: inCourse<ExamSummary>('exams'), materials: inCourse<ManagedMaterial>('materials'),
  addLearning: (course: string, title: string, signal: AbortSignal) =>
    teaching.send<{ learning: LearningDraft }>(`/authoring/learnings/${newId()}`, signal, 'PUT', { title, description: '', references: [], collectionId: course, owned: false, revision: null }),
  addSet: (course: string, title: string, signal: AbortSignal) =>
    teaching.send<{ practiceSet: PracticeSetSummary }>(`/practice-sets/${newId()}`, signal, 'PUT', { collectionId: course, title, examOnly: false, revision: null, questions: [], moved: [], removed: [] }),
}
