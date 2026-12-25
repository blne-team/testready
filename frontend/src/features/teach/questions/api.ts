import equal from 'fast-deep-equal'
import { practiceSetRequests, type ExamDraft, type ExamInput, type PracticeSetChanges, type PracticeSetPage, type PracticeSetSummary, type Question } from '@testready/shared'
import { about, whole } from '@/app/requests/data'
import { withQuery } from '@/app/requests/http'
import { orgFile, orgRead } from '@/app/access/organization'
import { readWhole } from '@/app/requests/paging'
import { teachApi } from '../api'

/** A practice set with every question of its draft, in order, and the place each is stored at, which may leave gaps. */
export interface WholeSet { practiceSet: PracticeSetSummary; questions: Question[]; positions: number[] }
/** What staff write of a practice set. */
export type SetContent = Pick<PracticeSetSummary, 'title' | 'examOnly'> & { questions: Question[] }

const placesOf = ({ questions, positions }: WholeSet) => new Map(questions.map((question, index) => [question.id, { question, position: positions[index]! }]))

/** The set as `request`, one of a save's, leaves the set `before`, in the order the Worker keeps. */
function after(before: WholeSet, { questions, moved, removed }: PracticeSetChanges, practiceSet: PracticeSetSummary): WholeSet {
  const places = placesOf(before)
  for (const id of removed) places.delete(id)
  for (const { id, position } of moved) places.set(id, { question: places.get(id)!.question, position })
  for (const { position, image, ...question } of questions) places.set(question.id, { question: { ...question, ...image && { image } }, position: position! })
  const rows = [...places.values()].sort((one, other) => one.position - other.position || (one.question.id < other.question.id ? -1 : 1))
  return { practiceSet, questions: rows.map(({ question }) => question), positions: rows.map(({ position }) => position) }
}

/**
 * What turns the questions of the set `saved` into `questions`: each one added or changed at its position, each other one
 * whose position changed, and each one removed.
 */
function changesOf(questions: readonly Question[], saved: WholeSet): PracticeSetChanges {
  const before = placesOf(saved)
  const changes: PracticeSetChanges = { questions: [], moved: [], removed: [] }
  questions.forEach((question, position) => {
    const previous = before.get(question.id)
    if (!previous || !equal(previous.question, question)) changes.questions.push({ ...question, image: question.image ?? null, position })
    else if (previous.position !== position) changes.moved.push({ id: question.id, position })
  })
  const kept = new Set(questions.map(({ id }) => id))
  changes.removed = saved.questions.flatMap(({ id }) => kept.has(id) ? [] : [id])
  return changes
}

const teaching = about('teaching')
const setAt = (id: string) => `/practice-sets/${encodeURIComponent(id)}`
const examAt = (id: string) => `/exams/${encodeURIComponent(id)}`

/** Practice sets and exams as their staff write and publish them. */
export const questionsApi = {
  set: (id: string) => teaching.one(setAt(id), signal => questionsApi.readSet(id, signal)),
  /** A set whole. A save between two pages starts the read over. */
  async readSet(id: string, signal: AbortSignal): Promise<WholeSet> {
    const { first, rows } = await readWhole((cursor, abort) => orgRead<PracticeSetPage>(withQuery(setAt(id), { cursor }), abort),
      ({ practiceSet, items }) => ({ revision: practiceSet.revision, rows: items }), signal)
    return { practiceSet: first.practiceSet, questions: rows.map(({ position: _position, ...question }) => question), positions: rows.map(({ position }) => position) }
  },
  /**
   * Saves `content` over the set `saved`, in as many requests as the changes need, each at the revision the one before
   * answered. `reached` hears the set as each of them leaves it, so that a save that fails midway goes on from there, and
   * what it stored can be taken back.
   */
  async saveSet(saved: WholeSet, content: SetContent, signal: AbortSignal, reached: (whole: WholeSet) => void): Promise<WholeSet> {
    const { id, collectionId } = saved.practiceSet
    let now = saved
    for (const request of practiceSetRequests({ collectionId, title: content.title, examOnly: content.examOnly }, changesOf(content.questions, saved))) {
      const { practiceSet } = await teaching.send<{ practiceSet: PracticeSetSummary }>(setAt(id), signal, 'PUT', { ...request, revision: now.practiceSet.revision })
      now = after(now, request, practiceSet)
      reached(now)
    }
    return now
  },
  publishSet: (id: string, revision: number, signal: AbortSignal) => teaching.send<{ practiceSet: PracticeSetSummary }>(`${setAt(id)}/publication`, signal, 'PUT', { revision }),
  removeSet: (id: string, signal: AbortSignal) => teaching.send<void>(setAt(id), signal, 'DELETE'),
  /** Stores an image under an id the browser chose, before the draft that shows it is saved. */
  storeImage: (course: string, id: string, image: Blob, signal: AbortSignal) =>
    orgFile<void>(`/collections/${encodeURIComponent(course)}/question-images/${encodeURIComponent(id)}`, image, signal),

  /** Every practice set of a course, for an exam to draw from. */
  sets: (course: string) => whole(teachApi.sets(course)),
  exam: (id: string) => teaching.one<{ exam: ExamDraft }>(examAt(id)),
  /** Saves an exam over `revision`; null for a new one. */
  saveExam: (id: string, exam: ExamInput & { collectionId: string; revision: number | null }, signal: AbortSignal) => teaching.send<{ exam: ExamDraft }>(examAt(id), signal, 'PUT', exam),
  publishExam: (id: string, revision: number, signal: AbortSignal) => teaching.send<{ exam: ExamDraft }>(`${examAt(id)}/publication`, signal, 'PUT', { revision }),
  withdrawExam: (id: string, signal: AbortSignal) => teaching.send<{ exam: ExamDraft }>(`${examAt(id)}/publication`, signal, 'DELETE'),
  removeExam: (id: string, signal: AbortSignal) => teaching.send<void>(examAt(id), signal, 'DELETE'),
}
