/**
 * Material passage search. `materialTerms` caps the words a query matches on, and material text is indexed in passages of about
 * `passageChars` characters that overlap by `passageOverlap`. A passage ends at the last paragraph or word break past
 * `passageBreakShare` of its length, or mid-word when there is none. One search of study materials takes a question of
 * `materialQueryChars` and answers `materialPassages` passages.
 */
export const searchLimits = {
  materialTerms: 24, passageChars: 1200, passageOverlap: 140, passageBreakShare: 0.72,
  materialQueryChars: 400, materialPassages: 8,
} as const
