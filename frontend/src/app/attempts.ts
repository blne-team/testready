import type { AttemptCommand, AttemptReviewPage, CatalogVersion, PracticeMode, SavedAttempt } from '@testready/shared'
import { hostedRequest, withQuery } from './http'

/** An attempt of the one engine behind Practice, lecture checkpoints and timed exams. */
const attemptPath = (id: string) => `/practice/attempts/${encodeURIComponent(id)}`

/**
 * A practice set in a practice mode (`count` for a random draw), a lecture checkpoint named by `lectureId`, or the
 * learner's open mistakes in a learning.
 */
export type PracticeStart = (CatalogVersion & { lectureId?: string; mode?: PracticeMode; count?: number }) | { learningId: string; mode: 'mistakes' }

/** Send only the start fields, in a stable order so a retry can identify the same request. */
export function practiceStartBody(start: PracticeStart) {
  if ('learningId' in start) return { learningId: start.learningId, mode: start.mode }
  const { slug, version, lectureId, mode = 'sequential', count } = start
  return { slug, version, lectureId, mode, count }
}

export const attemptsApi = {
  start: (id: string, body: ReturnType<typeof practiceStartBody>, signal: AbortSignal) =>
    hostedRequest<{ attempt: SavedAttempt }>(attemptPath(id), signal, 'PUT', body),
  attempt: (id: string, signal: AbortSignal) => hostedRequest<{ attempt: SavedAttempt }>(attemptPath(id), signal),
  change: (id: string, command: AttemptCommand, signal: AbortSignal) =>
    hostedRequest<{ attempt: SavedAttempt }>(attemptPath(id), signal, 'PATCH', command),
  review: (id: string, cursor: string | null, signal: AbortSignal) =>
    hostedRequest<AttemptReviewPage>(withQuery(`${attemptPath(id)}/review`, { cursor }), signal),
}
