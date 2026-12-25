import type { AttemptSummary, LearnerSet } from '@testready/shared'
import { about } from '@/app/requests/data'

const progress = about('progress')
/** A practice set, and the attempts a learner made. */
export const practiceApi = {
  set: (id: string) => progress.one<{ set: LearnerSet }>(`/practice/sets/${encodeURIComponent(id)}`),
  history: () => progress.list<AttemptSummary>('/practice/attempts'),
}
