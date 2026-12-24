import { actingMember, personMay } from './rule'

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
