import { collectionAccess, contentAccess, previewAccess, previewItem, type ContentReach } from './access-sql'

/**
 * A learning `g` in collection `c` the account `account` (by default `?1`) may read: the collection is live, and the
 * learning is either a published staff learning or the account's own (an own learning is published as it is saved). The
 * audience reads both; with `reach` 'preview', a member of the collection's preview also reads a staff learning with a
 * published preview module, and only those modules (`visibleModule`). Callers check the account's grants.
 */
export const readableLearning = (g = 'g', c = 'c', account = '?1', reach: ContentReach = 'preview') => `${c}.id = ${g}.collection_id
  AND ${c}.archived_at IS NULL AND ${g}.published_revision IS NOT NULL AND (${g}.owner_id IS NULL OR ${g}.owner_id = ${account})
  AND (${collectionAccess(account, c)}${reach === 'preview' ? ` OR (${g}.owner_id IS NULL AND ${previewAccess(account, c, `EXISTS (
    SELECT 1 FROM learning_modules previewed WHERE previewed.learning_id = ${g}.id AND previewed.published_revision IS NOT NULL
      AND ${previewItem(c, 'module', 'previewed.id')})`)})` : ''})`

/**
 * Module `m` is published, and the account `account` reads it: through its collection's audience, or as a preview item.
 * Learners see it and the lectures published in it.
 */
export const visibleModule = (m = 'm', account = '?1') => `${m}.published_revision IS NOT NULL AND EXISTS (SELECT 1
  FROM learnings module_learning JOIN collections module_collection ON module_collection.id = module_learning.collection_id
  WHERE module_learning.id = ${m}.learning_id AND ${contentAccess(account, 'module_collection', previewItem('module_collection', 'module', `${m}.id`))})`

/**
 * Lecture `l` is published, and the module it was published in still is, where the account `account` reads it. Callers
 * still check that the learning is readable.
 */
export const visibleLecture = (l = 'l', account = '?1') => `${l}.published_revision IS NOT NULL
  AND EXISTS (SELECT 1 FROM learning_modules v WHERE v.id = ${l}.published_module_id AND ${visibleModule('v', account)})`

/** The published lecture `l`, its learning `g` and collection `c`. */
export const lectureFrom = 'FROM learning_lectures l JOIN learnings g ON g.id = l.learning_id JOIN collections c ON c.id = g.collection_id'
export const learningFrom = 'FROM learnings g JOIN collections c ON c.id = g.collection_id'
