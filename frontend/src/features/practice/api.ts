import type { AttemptSummary, ItemPage, LearnerSet } from '@testready/shared'
import { withQuery } from '@/app/http'
import { orgRequest } from '@/app/organization'

/** A practice set, and the attempts a learner made. */
export const practiceApi = {
  set: (id: string, signal: AbortSignal) => orgRequest<{ set: LearnerSet }>(`/practice/sets/${encodeURIComponent(id)}`, signal),
  history: (cursor: string | null, signal: AbortSignal) => orgRequest<ItemPage<AttemptSummary>>(withQuery('/practice/attempts', { cursor }), signal),
}
