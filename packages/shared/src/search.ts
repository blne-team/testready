import type { LearnerQuestion } from './question.ts'

/**
 * Catalog question search and material passage search. `catalogMatches` is how many questions one search returns,
 * `catalogTerms` and `materialTerms` cap the words a query matches on, and material text is indexed in passages of about
 * `passageChars` characters that overlap by `passageOverlap`. A passage ends at the last paragraph or word break past
 * `passageBreakShare` of its length, or mid-word when there is none. One search of study materials takes a question of
 * `materialQueryChars` and answers `materialPassages` passages.
 */
export const searchLimits = {
  catalogMatches: 12, catalogTerms: 12, materialTerms: 24, passageChars: 1200, passageOverlap: 140, passageBreakShare: 0.72,
  materialQueryChars: 400, materialPassages: 8,
} as const

/** A published practice question a catalog search found, with the practice set release it belongs to. */
export interface QuestionMatch extends Pick<LearnerQuestion, 'id' | 'item'> {
  setTitle: string
  collectionTitle: string
  version: number
}
