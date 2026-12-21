import { collectionAccess, contentAccess, learningAccess, liveAccount, paidAccess, previewAccess, previewItem, type ContentReach } from './access-sql'

/**
 * A learning `g` in collection `c` the account `account` (by default `?1`) may read: the collection is live, and the
 * learning is either a published staff learning or the account's own (an own learning is published as it is saved). The
 * audience reads both; with `reach` 'preview', a member of the collection's preview also reads a staff learning with a
 * published preview module, and only those modules (`visibleModule`). Callers check the account's grants.
 */
export const readableLearning = (g = 'g', c = 'c', account = '?1', reach: ContentReach = 'preview') => `${c}.id = ${g}.collection_id
  AND ${g}.published_revision IS NOT NULL AND (${g}.owner_id IS NULL OR ${g}.owner_id = ${account})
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
 * Module `m` is published, and the account `account` sees it as paid content: it reads the module's collection through its
 * preview alone, which leaves the module out (`paidAccess`).
 */
export const paidModule = (m = 'm', account = '?1') => `${m}.published_revision IS NOT NULL AND EXISTS (SELECT 1
  FROM learnings paid_learning JOIN collections paid_collection ON paid_collection.id = paid_learning.collection_id
  WHERE paid_learning.id = ${m}.learning_id AND ${paidAccess(account, 'paid_collection', previewItem('paid_collection', 'module', `${m}.id`))})`

/** Lecture `l` is published in a module that is paid content for the account `account` (`paidModule`). */
export const paidLecture = (l = 'l', account = '?1') => `${l}.published_revision IS NOT NULL
  AND EXISTS (SELECT 1 FROM learning_modules v WHERE v.id = ${l}.published_module_id AND ${paidModule('v', account)})`

/**
 * Lecture `l` of a staff learning is announced but not published (`LectureInput.announced`), in a module the account
 * `account` sees, free or paid: learners find its draft title in the syllabus as coming soon, and cannot open it.
 */
export const announcedLecture = (l = 'l', account = '?1') => `${l}.published_revision IS NULL
  AND json_extract(${l}.draft, '$.announced') = 1
  AND EXISTS (SELECT 1 FROM learnings announced_learning WHERE announced_learning.id = ${l}.learning_id AND announced_learning.owner_id IS NULL)
  AND EXISTS (SELECT 1 FROM learning_modules v WHERE v.id = ${l}.module_id AND (${visibleModule('v', account)} OR ${paidModule('v', account)}))`

/**
 * Lecture `l` is published, and the module it was published in still is, where the account `account` reads it. Callers
 * still check that the learning is readable.
 */
export const visibleLecture = (l = 'l', account = '?1') => `${l}.published_revision IS NOT NULL
  AND EXISTS (SELECT 1 FROM learning_modules v WHERE v.id = ${l}.published_module_id AND ${visibleModule('v', account)})`

/** A learner operation on a learning's content. */
type LearnerOperation = 'learning.read' | 'ai.learning_explain' | 'learning.boards'
/** The tutor reaches a collection's content through its audience alone; reading and boards also reach its preview. */
const reachOf = (operation: LearnerOperation): ContentReach => operation === 'ai.learning_explain' ? 'audience' : 'preview'

/**
 * Learning `g` in collection `c` is one the learner ?1, signed in with session ?2, can use for `operation`: readable
 * (`readableLearning`) through `reach`, with the operation's grants.
 */
export const learningRead = (operation: 'learning.read' | 'ai.learning_explain' = 'learning.read', reach = reachOf(operation)) =>
  `${readableLearning('g', 'c', '?1', reach)} AND ${liveAccount('?1', learningAccess(operation), '?2')}`

/**
 * Lecture `l` of learning `g` in collection `c` is published where the learner ?1, signed in with session ?2, can use it
 * for `operation`: through the collection's audience, or its preview unless the tutor uses it.
 */
export const lectureRead = (operation: LearnerOperation = 'learning.read', reach = reachOf(operation)) =>
  `${visibleLecture()} AND ${readableLearning('g', 'c', '?1', reach)} AND ${liveAccount('?1', learningAccess(operation), '?2')}`

/** The published lecture `l`, its learning `g` and collection `c`. */
export const lectureFrom = 'FROM learning_lectures l JOIN learnings g ON g.id = l.learning_id JOIN collections c ON c.id = g.collection_id'
export const learningFrom = 'FROM learnings g JOIN collections c ON c.id = g.collection_id'

/** Learning `g` in collection `c` is learning ?3, which the learner ?1, signed in with session ?2, can add boards and materials of their own to. */
export const ownWorkAllowed = `g.id = ?3 AND ${readableLearning()} AND ${liveAccount('?1', learningAccess('learning.boards'), '?2')}`
/** The learning ?3 the learner ?1 can add boards and materials of their own to. */
export const ownWorkLearning = `SELECT g.id ${learningFrom} WHERE ${ownWorkAllowed}`
