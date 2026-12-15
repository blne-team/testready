import type { LectureAttempt } from '@testready/shared'

export function latestCompletedCheckpoints(attempts: readonly LectureAttempt[]) {
  const latest = new Map<string, LectureAttempt>()
  for (const attempt of attempts) {
    if (attempt.status !== 'completed') continue
    const previous = latest.get(attempt.lectureId)
    if (!previous || attempt.updatedAt > previous.updatedAt ||
      (attempt.updatedAt === previous.updatedAt && attempt.id > previous.id)) latest.set(attempt.lectureId, attempt)
  }
  return latest
}
