import type { AttemptCommand, CatalogVersion, PracticeMode, SavedAttempt } from '@testready/shared'
import { hostedRequest } from './http'

/** An attempt of the one engine behind Practice, lecture checkpoints and timed exams. */
export const attemptPath = (id: string) => `/practice/attempts/${encodeURIComponent(id)}`

/** A practice set in a practice mode (`count` for a random draw), or a lecture checkpoint named by `lectureId`. */
export type PracticeStart = CatalogVersion & { lectureId?: string; mode?: PracticeMode; count?: number }

export const attemptsApi = {
  start: (id: string, { slug, version, lectureId, mode, count }: PracticeStart, signal: AbortSignal) =>
    hostedRequest<{ attempt: SavedAttempt }>(attemptPath(id), signal, 'PUT', { slug, version, lectureId, mode, count }),
  attempt: (id: string, signal: AbortSignal) => hostedRequest<{ attempt: SavedAttempt }>(attemptPath(id), signal),
  change: (id: string, command: AttemptCommand, signal: AbortSignal) =>
    hostedRequest<{ attempt: SavedAttempt }>(attemptPath(id), signal, 'PATCH', command),
}
