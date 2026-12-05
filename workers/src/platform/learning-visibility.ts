import { collectionAccess } from './access-sql'

/**
 * A learning `g` in collection `c` the account `account` (by default `?1`) may read: the collection is live and its
 * audience includes the account, and the learning is either a published staff learning or the account's own (an own
 * learning is published as it is saved). Callers check the account's grants.
 */
export const readableLearning = (g = 'g', c = 'c', account = '?1') => `${c}.id = ${g}.collection_id AND ${c}.archived_at IS NULL
  AND ${collectionAccess(account, c)} AND ${g}.published_revision IS NOT NULL AND (${g}.owner_id IS NULL OR ${g}.owner_id = ${account})`

/** Module `m` is published; learners see it and the lectures published in it. */
export const visibleModule = (m = 'm') => `${m}.published_revision IS NOT NULL`

/** Lecture `l` is published, and the module it was published in still is. Callers still check that the learning is readable. */
export const visibleLecture = (l = 'l') => `${l}.published_revision IS NOT NULL
  AND EXISTS (SELECT 1 FROM learning_modules v WHERE v.id = ${l}.published_module_id AND ${visibleModule('v')})`

/** The published lecture `l`, its learning `g` and collection `c`. */
export const lectureFrom = 'FROM learning_lectures l JOIN learnings g ON g.id = l.learning_id JOIN collections c ON c.id = g.collection_id'
export const learningFrom = 'FROM learnings g JOIN collections c ON c.id = g.collection_id'
