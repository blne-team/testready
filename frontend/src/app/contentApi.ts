import type { ManagedLearningPage, WritableCollection } from '@testready/shared'
import { hostedRequest, withQuery } from './http'

/** What Generate and a collection's learnings read of the collections they work in. */
export const contentApi = {
  /** A page of a collection's staff learnings. */
  collectionLearnings: (id: string, cursor: string | null, signal: AbortSignal) =>
    hostedRequest<ManagedLearningPage>(withQuery(`/learning/authoring/collections/${encodeURIComponent(id)}/learnings`, { cursor }), signal),
  /** The collections the account may save content into. */
  writableCollections: (signal: AbortSignal) => hostedRequest<{ collections: WritableCollection[] }>('/manager/collections/writable', signal),
}
