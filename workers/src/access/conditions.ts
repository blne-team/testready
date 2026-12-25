import type { Permission } from '@testready/shared'
import { sqlNow } from '../platform/access-sql'
import { actingMember, allowed, mayOpenInside, personMay } from './rule'

/**
 * The conditions of the access rule beside roles (design/platform/access.md, Conditions), as SQL a statement adds to
 * `allowed`. As there, ?1 is the organization and ?2 the digest of the session.
 */

/** Collection `collection` (a SQL expression) is open to its learners: published, and not archived. */
export const collectionOpen = (collection: string) => `EXISTS (SELECT 1 FROM collections offered WHERE offered.organization_id = ?1
  AND offered.id = ${collection} AND offered.published_at IS NOT NULL AND offered.archived_at IS NULL)`

/**
 * The place of a member's own work: learning `learning` (a SQL expression) opens for the person, who may keep boards and
 * materials of their own in it. What they may do in a learning they made is decided at its collection.
 */
export const ownWorkPlace = (learning: string) => `EXISTS (SELECT 1 FROM learnings place WHERE place.organization_id = ?1 AND place.id = ${learning}
  AND place.published_revision IS NOT NULL AND ${collectionOpen('place.collection_id')}
  AND CASE WHEN place.owner_id IS NULL THEN ${personMay('learning.boards', 'place.id')}
    ELSE place.owner_id = ${actingMember} AND ${personMay('learning.boards', 'place.collection_id')} END)`

/** The member may study own learning `g` (a row alias): it is theirs, and its collection is open to them. */
const ownOpens = (g: string) => `(${g}.owner_id IS NOT NULL AND ${allowed('personal.view', `${g}.id`)} AND ${collectionOpen(`${g}.collection_id`)} AND ${personMay('learning.view', `${g}.collection_id`)})`

/**
 * The session may study `whole`, a learning or a module, or something published in it that opens by itself: a lecture, or a
 * module that has none yet, of the modules `shelf` that `modules` selects.
 */
const studied = (whole: string, modules: string) => `CASE WHEN ${mayOpenInside('learning.view', whole)}
  THEN EXISTS (SELECT 1 FROM (SELECT ${whole} AS id UNION ALL SELECT IFNULL(inside.id, shelf.id) FROM learning_modules shelf
    LEFT JOIN learning_lectures inside INDEXED BY learning_lectures_published_module ON inside.organization_id = ?1 AND inside.published_module_id = shelf.id AND inside.published_revision IS NOT NULL
    WHERE shelf.organization_id = ?1 AND ${modules} AND shelf.published_revision IS NOT NULL) part WHERE ${allowed('learning.view', 'part.id')})
  ELSE ${allowed('learning.view', whole)} END`

/** Module `m` of learning `g` (row aliases) opens for the session: published, in an open collection, and they may study it or a lecture in it, or in their own learning. */
export const moduleOpens = (m: string, g: string) => `(${m}.published_revision IS NOT NULL AND CASE WHEN ${g}.owner_id IS NULL
  THEN ${collectionOpen(`${g}.collection_id`)} AND ${studied(`${m}.id`, `shelf.id = ${m}.id`)} ELSE ${ownOpens(g)} END)`

/** Learning `g` (a row alias) opens for the session: published, and they may study it or something in it. They see only what opens, and the titles of what they may know of. */
export const learningOpens = (g: string) => `(${g}.published_revision IS NOT NULL AND CASE WHEN ${g}.owner_id IS NULL
  THEN ${collectionOpen(`${g}.collection_id`)} AND ${studied(`${g}.id`, `shelf.learning_id = ${g}.id`)} ELSE ${ownOpens(g)} END)`

/** Lecture `l` of learning `g` (row aliases) opens for the session: published in a published module, with `learning.view` on it, in a published learning. */
export const lectureOpens = (l: string, g: string) => `(${l}.published_revision IS NOT NULL AND ${g}.published_revision IS NOT NULL
  AND EXISTS (SELECT 1 FROM learning_modules shelf WHERE shelf.organization_id = ?1 AND shelf.id = ${l}.published_module_id AND shelf.published_revision IS NOT NULL)
  AND CASE WHEN ${g}.owner_id IS NULL THEN ${allowed('learning.view', `${l}.id`)} AND ${collectionOpen(`${g}.collection_id`)} ELSE ${ownOpens(g)} END)`

/**
 * The session may use `permission` on `item`, a learning, module or lecture in learning `g` (a row alias). In a learning a
 * member made, which holds no roles, it is what the person may do at the collection they made it from.
 */
export const learnerMay = (permission: Permission, item: string, g: string) =>
  `CASE WHEN ${g}.owner_id IS NULL THEN ${allowed(permission, item)} ELSE ${personMay(permission, `${g}.collection_id`)} END`

/** The person behind the session has a timed exam running, which pauses the tutor and their agents in the organization. */
export const examUnderWay = `EXISTS (SELECT 1 FROM attempts running INDEXED BY attempts_running_exam WHERE running.organization_id = ?1 AND running.member_id = ${actingMember}
  AND running.kind = 'exam' AND running.status = 'in_progress' AND running.deadline_at > ${sqlNow})`
