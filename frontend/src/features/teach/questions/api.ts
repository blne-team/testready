import equal from 'fast-deep-equal'
import { practiceSetRequests, type ExamDraft, type ExamInput, type PracticeSetChanges, type PracticeSetPage, type PracticeSetSummary, type Question } from '@testready/shared'
import { about, whole } from '@/app/data'
import { withQuery } from '@/app/http'
import { orgFile, orgRead } from '@/app/organization'
import { readWhole } from '@/app/paging'
import { teachApi } from '../api'

/** A practice set with every question of its draft, in order. */
export interface WholeSet { practiceSet: PracticeSetSummary; questions: Question[] }
/** What staff write of a practice set. */
export type SetContent = Pick<PracticeSetSummary, 'title' | 'examOnly'> & { questions: Question[] }

/**
 * What turns a set's `saved` questions into `questions`: each one added or changed at its position, each other one whose
 * position changed, and each one removed.
 */
function changesOf(questions: readonly Question[], saved: readonly Question[]): PracticeSetChanges {
  const before = new Map(saved.map((question, position) => [question.id, { question, position }]))
  const changes: PracticeSetChanges = { questions: [], moved: [], removed: [] }
  questions.forEach((question, position) => {
    const previous = before.get(question.id)
    if (!previous || !equal(previous.question, question)) changes.questions.push({ ...question, position })
    else if (previous.position !== position) changes.moved.push({ id: question.id, position })
  })
  const kept = new Set(questions.map(({ id }) => id))
  changes.removed = saved.flatMap(({ id }) => kept.has(id) ? [] : [id])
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
    return { practiceSet: first.practiceSet, questions: rows }
  },
  /**
   * Saves `content` over the `saved` questions of `set`, in as many requests as the changes need, each at the revision the one
   * before answered. `reached` hears each of them, so that a save that fails midway goes on from there: repeating a change
   * is harmless.
   */
  async saveSet(set: Pick<PracticeSetSummary, 'id' | 'collectionId'>, content: SetContent, saved: readonly Question[], from: number, signal: AbortSignal, reached: (revision: number) => void): Promise<WholeSet> {
    let practiceSet: PracticeSetSummary | undefined
    let revision = from
    for (const request of practiceSetRequests({ collectionId: set.collectionId, title: content.title, examOnly: content.examOnly }, changesOf(content.questions, saved))) {
      ({ practiceSet } = await teaching.send<{ practiceSet: PracticeSetSummary }>(setAt(set.id), signal, 'PUT', { ...request, revision }))
      revision = practiceSet.revision
      reached(revision)
    }
    return { practiceSet: practiceSet!, questions: content.questions }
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
