/** Released practice sets in SQL. ?1 is the organization in every statement that uses it. */

/** Release `release` (a row of `catalog_releases`) is the newest of its practice set. */
const newestRelease = (release: string) => `${release}.version = (SELECT MAX(newest.version) FROM catalog_releases newest
  WHERE newest.organization_id = ?1 AND newest.practice_set_id = ${release}.practice_set_id)`

/** Practice set `set` is released for practice, not kept for exams (its newest release says). */
export const practisable = (set: string) => `EXISTS (SELECT 1 FROM catalog_releases offered WHERE offered.organization_id = ?1 AND offered.practice_set_id = ${set}
  AND offered.exam_only = 0 AND ${newestRelease('offered')})`

/** How many questions release `release` has. */
const releaseQuestions = (release: string) => `(SELECT COUNT(*) FROM catalog_questions asked
  WHERE asked.organization_id = ?1 AND asked.practice_set_id = ${release}.practice_set_id AND asked.version = ${release}.version)`

/**
 * The released sets an exam's sections draw from: each section `s` of `terms` (an exam's draft or publication) joined to
 * the newest release `r` of its set in collection `collection`. A section whose set has no release there has no row.
 */
const sectionReleases = (terms: string, collection: string) => `json_each(${terms}, '$.sections') s
  JOIN practice_sets drawn ON drawn.organization_id = ?1 AND drawn.id = json_extract(s.value, '$.setId') AND drawn.collection_id = ${collection}
  JOIN catalog_releases r ON r.organization_id = ?1 AND r.practice_set_id = drawn.id AND ${newestRelease('r')}`

/** Every section of exam terms `terms` names a practice set of collection `collection`, released or not. */
export const sectionsInCollection = (terms: string, collection: string) => `NOT EXISTS (SELECT 1 FROM json_each(${terms}, '$.sections') s
  WHERE NOT EXISTS (SELECT 1 FROM practice_sets named WHERE named.organization_id = ?1 AND named.id = json_extract(s.value, '$.setId') AND named.collection_id = ${collection}))`

/** Every section of exam terms `terms` draws from a released practice set of collection `collection`. */
export const sectionsReleased = (terms: string, collection: string) => `(SELECT COUNT(*) FROM ${sectionReleases(terms, collection)}) = json_array_length(${terms}, '$.sections')`

/** How many questions an attempt at exam terms `terms` asks: each section's count, or all of its set when it has fewer. */
export const examQuestions = (terms: string, collection: string) =>
  `(SELECT COALESCE(SUM(MIN(json_extract(s.value, '$.count'), ${releaseQuestions('r')})), 0) FROM ${sectionReleases(terms, collection)})`

