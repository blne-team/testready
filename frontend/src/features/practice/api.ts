import type { AttemptSummary, ItemPage, LearnerExam, LearnerSet } from '@testready/shared'
import { withQuery } from '@/app/http'
import { orgRequest } from '@/app/organization'

/** What a learner can practise and take, and the attempts they made. */
export const practiceApi = {
  sets: (cursor: string | null, signal: AbortSignal) => orgRequest<ItemPage<LearnerSet>>(withQuery('/practice/sets', { cursor }), signal),
  set: (id: string, signal: AbortSignal) => orgRequest<{ set: LearnerSet }>(`/practice/sets/${encodeURIComponent(id)}`, signal),
  exams: (cursor: string | null, signal: AbortSignal) => orgRequest<ItemPage<LearnerExam>>(withQuery('/practice/exams', { cursor }), signal),
  history: (cursor: string | null, signal: AbortSignal) => orgRequest<ItemPage<AttemptSummary>>(withQuery('/practice/attempts', { cursor }), signal),
}
