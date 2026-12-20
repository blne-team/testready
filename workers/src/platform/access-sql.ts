import { learningOperations, requiredGrants, type CollectionManagementPermission, type GroupManagementPermission, type LearningOperation, type ManagerPermission, type PreviewItemKind } from '@testready/shared'

/**
 * The current time in epoch milliseconds, as SQL: the one clock of statements that compare stored times, which also holds
 * inside a batch, where a time bound from the Worker would have been read before the batch ran.
 */
export const sqlNow = "CAST(unixepoch('subsec') * 1000 AS INTEGER)"

export const activeAccount = (account: string) => `${account}.status = 'active'`
/** Whether account `account` (a SQL expression) lets the site keep its tutor conversations (its Settings preference). */
export const savesConversations = (account: string) => `(SELECT save_ai_conversations FROM users WHERE id = ${account}) = 1`
export const activeSession = (session: string) => `${session}.expires_at > ${sqlNow}`

export function learningGrantRows(account: string) {
  return `SELECT permission FROM account_permissions WHERE user_id = ${account}
    UNION ALL
    SELECT p.value AS permission FROM group_members m JOIN learner_groups g ON g.id = m.group_id, json_each(g.permissions) p
    WHERE m.user_id = ${account}`
}

/** Whether the acting account, `actor` in `liveAccount` conditions and the access predicates below, is an owner. */
export const ownerRole = "actor.role = 'owner'"

/** Whether session `session` (a row alias) is one a person signed in to in a browser, rather than one an agent acts in. */
export const browserSession = (session: string) => `${session}.agent_id IS NULL`

/** The account of browser session `token` (a SQL expression for its digest) while the session is live and the account active. */
export const browserAccount = (token: string) => `(SELECT actor.id FROM sessions session JOIN users actor ON actor.id = session.user_id
  WHERE session.token_digest = ${token} AND ${browserSession('session')} AND ${activeSession('session')} AND ${activeAccount('actor')})`

export function liveAccount(account: string, condition = '1', token = '?') {
  return `EXISTS (SELECT 1 FROM users actor JOIN sessions session ON session.user_id = actor.id
    WHERE actor.id = ${account} AND session.token_digest = ${token}
      AND ${activeAccount('actor')} AND ${activeSession('session')} AND ${condition})`
}

export function learningAccess(operation: LearningOperation) {
  const permissions = learningOperations[operation]
  return `(${ownerRole} OR (SELECT COUNT(DISTINCT permission) FROM (${learningGrantRows('actor.id')})
    WHERE permission IN (${permissions.map(permission => `'${permission}'`).join(', ')})) = ${permissions.length})`
}

function staffAccess(grants: string) {
  return `(${ownerRole} OR (actor.role = 'manager' AND ${grants}))`
}

/** Whether session `token` of account `account` (SQL expressions) is live and belongs to an owner. */
export const ownerAccess = (account: string, token: string) => liveAccount(account, ownerRole, token)

export function siteStaffAccess(permission: ManagerPermission) {
  return staffAccess(requiredGrants(permission).map(grant =>
    `EXISTS (SELECT 1 FROM management_grants WHERE user_id = actor.id AND group_id IS NULL AND permission = '${grant}')`,
  ).join(' AND '))
}

export function collectionStaffAccess(permission: CollectionManagementPermission, collectionId: string) {
  const assigned = requiredGrants(permission).map(grant =>
    `EXISTS (SELECT 1 FROM collection_management_grants scoped WHERE scoped.user_id = actor.id
      AND scoped.collection_id = ${collectionId} AND scoped.permission = '${grant}')`).join(' AND ')
  return `(${siteStaffAccess(permission)} OR (actor.role = 'manager' AND ${assigned}))`
}

export function groupStaffAccess(permission: GroupManagementPermission, groupId: string) {
  return staffAccess(`EXISTS (SELECT 1 FROM management_grants action WHERE action.user_id = actor.id
    AND action.permission = '${permission}' AND (action.group_id IS NULL OR action.group_id = ${groupId})
    AND EXISTS (SELECT 1 FROM management_grants reader WHERE reader.user_id = actor.id
      AND reader.permission = 'groups.read' AND reader.group_id IS action.group_id))`)
}

/** Collection `collection` is live: published, and not archived. */
const liveCollection = (collection: string) => `${collection}.published_at IS NOT NULL AND ${collection}.archived_at IS NULL`

/**
 * Account `account` is in the audience of live collection `collection` (SQL expressions supplied by repository code, a
 * bind or an owned row): the audience is every signed-in account, or the members of the collection's groups.
 */
export function collectionAccess(account = '?', collection = 'c') {
  return `${liveCollection(collection)} AND (${collection}.audience = 'signed_in' OR EXISTS (
    SELECT 1 FROM collection_groups cg JOIN group_members gm ON gm.group_id = cg.group_id
    WHERE cg.collection_id = ${collection}.id AND gm.user_id = ${account}
  ))`
}

/**
 * Who reaches a collection's content: its audience alone, as the tutors, own learnings and tutor report review require,
 * or its audience and the members of its preview groups, for the preview items.
 */
export type ContentReach = 'audience' | 'preview'

/** Item `item` (a SQL expression) of kind `kind` is one of collection `collection`'s preview items. */
export const previewItem = (collection: string, kind: PreviewItemKind, item: string) => `EXISTS (SELECT 1 FROM collection_preview_items preview_item
  WHERE preview_item.collection_id = ${collection}.id AND preview_item.kind = '${kind}' AND preview_item.item_id = ${item})`

/**
 * Account `account` reads what `previewed` (a SQL condition built from `previewItem`) admits as a preview of collection
 * `collection`: the collection is published and live, and the account is a member of one of its preview groups.
 */
export const previewAccess = (account: string, collection: string, previewed: string) => `(${liveCollection(collection)}
  AND EXISTS (SELECT 1 FROM collection_preview_groups preview_group
    JOIN group_members preview_member ON preview_member.group_id = preview_group.group_id
    WHERE preview_group.collection_id = ${collection}.id AND preview_member.user_id = ${account}) AND (${previewed}))`

/**
 * Account `account` sees content of live collection `collection` as paid: it reads the collection through the preview
 * alone, outside the audience, and `previewed` (a SQL condition built from `previewItem`) does not admit the item. Lists
 * show such content without opening it (`PaidContent`).
 */
export const paidAccess = (account: string, collection: string, previewed: string) =>
  `(NOT (${collectionAccess(account, collection)}) AND ${previewAccess(account, collection, `NOT (${previewed})`)})`

/**
 * Account `account` reads content of live collection `collection` that `previewed` (a SQL condition built from
 * `previewItem`) admits as a preview item: through the audience, which reads all of the collection, or through the
 * preview. Callers check the account's grants.
 */
export const contentAccess = (account: string, collection: string, previewed: string) =>
  `((${collectionAccess(account, collection)}) OR ${previewAccess(account, collection, previewed)})`

/**
 * Material `m` (of either scope, `materials`) is one the account `account` reads at its publication: a collection's
 * material in a live collection it reaches (`reach`: the audience, or also the preview when the material is a preview
 * item), or its own material in learning `learning` (a SQL expression; NULL admits no own material). Callers check the
 * account's grants, and that it still reads the learning an own material belongs to.
 */
export const materialAccess = (m: string, account: string, reach: ContentReach, learning: string) => `CASE WHEN ${m}.user_id IS NULL
  THEN EXISTS (SELECT 1 FROM collections source WHERE source.id = ${m}.collection_id AND ${reach === 'preview'
    ? contentAccess(account, 'source', previewItem('source', 'material', `${m}.id`)) : collectionAccess(account, 'source')})
  ELSE ${m}.user_id = ${account} AND ${m}.learning_id IS ${learning} END`
