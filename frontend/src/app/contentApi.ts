import equal from 'fast-deep-equal'
import {
  practiceSetRequests, type ManagedLearningPage, type PracticeSetChanges, type PracticeSetForm, type PracticeSetSummary, type Question, type WritableCollection,
} from '@testready/shared'
import { hostedRequest, withQuery } from './http'

/**
 * The changes that turn a practice set's saved questions (`saved`, in order; empty for a new draft) into the form's: each
 * question added or changed at its position, each other question whose position changed, and each question removed.
 */
export function practiceSetChanges(form: Pick<PracticeSetForm, 'questions'>, saved: Question[]): PracticeSetChanges {
  const before = new Map(saved.map((question, position) => [question.id, { question, position }]))
  const changes: PracticeSetChanges = { questions: [], moved: [], removed: [] }
  form.questions.forEach((question, position) => {
    const previous = before.get(question.id)
    if (!previous || !equal(previous.question, question)) changes.questions.push({ ...question, position })
    else if (previous.position !== position) changes.moved.push({ id: question.id, position })
  })
  const kept = new Set(form.questions.map(question => question.id))
  changes.removed = saved.flatMap(({ id }) => kept.has(id) ? [] : [id])
  return changes
}

/**
 * Content writes that more than one area makes: the manager workspace's practice set editor and import, and Generate,
 * which saves the questions it writes as a new practice set draft.
 */
export const contentApi = {
  /** A page of a collection's staff learnings. */
  collectionLearnings: (id: string, cursor: string | null, signal: AbortSignal) =>
    hostedRequest<ManagedLearningPage>(withQuery(`/learning/authoring/collections/${encodeURIComponent(id)}/learnings`, { cursor }), signal),
  /** The collections the account may save content into. */
  writableCollections: (signal: AbortSignal) => hostedRequest<{ collections: WritableCollection[] }>('/manager/collections/writable', signal),
  /**
   * Saves `changes` to practice set draft `draft.id` from `draft.revision` (null for a new draft), in as many requests as
   * they need (`practiceSetRequests`), one after another, each at the revision the one before answered. `onSaved` hears
   * each request's draft, so a save that fails midway can be repeated from the revision it reached: repeating a change is
   * harmless. Answers the draft as the last request saved it.
   */
  async savePracticeSet(draft: Pick<PracticeSetForm, 'id' | 'collectionId' | 'title' | 'examOnly' | 'revision'>, changes: PracticeSetChanges,
    signal: AbortSignal, onSaved?: (saved: PracticeSetSummary) => void) {
    let revision = draft.revision
    let saved: PracticeSetSummary | undefined
    for (const request of practiceSetRequests(draft, changes)) {
      saved = (await hostedRequest<{ practiceSet: PracticeSetSummary }>(`/manager/practice-sets/${encodeURIComponent(draft.id)}`, signal, 'PUT',
        { ...request, revision })).practiceSet
      revision = saved.revision
      onSaved?.(saved)
    }
    return saved!
  },
}
