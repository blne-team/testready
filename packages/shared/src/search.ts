/**
 * Catalog question search and study-material passage search. `catalogMatches` is how many questions one search returns,
 * `catalogTerms` and `materialTerms` cap the words a query matches on, and material text is indexed in passages of about
 * `passageChars` characters that overlap by `passageOverlap`.
 */
export const searchLimits = { catalogMatches: 12, catalogTerms: 12, materialTerms: 24, passageChars: 1200, passageOverlap: 140 } as const
