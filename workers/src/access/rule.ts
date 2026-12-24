import { permissions, permissionsNeeded, type Permission } from '@testready/shared'
import { sqlNow } from '../platform/access-sql'

/**
 * The access rule (design/platform/access.md): may the member behind this session do this, here? Every statement that uses
 * it binds the organization as ?1 and the digest of the session as ?2. Who acts, and through which agent, is found from
 * the session, so no caller can name someone else or forget an agent's limit. A permission comes from the typed catalogue
 * and never from a request, so it is written into the SQL as it is.
 */

/** The member behind the session, in an active membership of the active organization, and the agent they act through, if any. */
const actor = `SELECT member.id AS member_id, agent.id AS agent_id
  FROM sessions session
  JOIN accounts account ON account.id = session.account_id AND account.status = 'active'
  JOIN memberships member ON member.account_id = account.id AND member.organization_id = ?1 AND member.status = 'active'
  JOIN organizations organization ON organization.id = member.organization_id AND organization.status = 'active'
  LEFT JOIN agent_connections agent ON agent.session_digest = session.token_digest
  WHERE session.token_digest = ?2 AND session.expires_at > ${sqlNow}
    AND CASE session.agent WHEN 0 THEN agent.id IS NULL ELSE agent.organization_id = member.organization_id END`

/** Whose roles count for the person: their own, everyone's in the organization, and their groups'. */
const person = `WITH actor AS (${actor})
  SELECT member_id FROM actor UNION ALL SELECT ?1 FROM actor
  UNION ALL SELECT joined.group_id FROM actor JOIN group_members joined ON joined.organization_id = ?1 AND joined.member_id = actor.member_id`
/** The agent, whose own roles limit what it may do for the person. */
const agent = `SELECT agent_id FROM (${actor}) WHERE agent_id IS NOT NULL`
/** The session is not an agent's. An agent's session stays marked, so it never counts as its person's own. */
export const inPerson = 'NOT EXISTS (SELECT 1 FROM sessions marked WHERE marked.token_digest = ?2 AND marked.agent = 1)'

const literal = (permission: Permission) => `'${permission}'`
/** The role assignment `given` (a row alias) has not ended. */
const current = (given: string) => `(${given}.expires_at IS NULL OR ${given}.expires_at > ${sqlNow})`

/** The scopes where `principals` hold a role now, with `permission` (a SQL expression) in it when one is named. */
const scopesOf = (principals: string, permission?: string) => `SELECT given.scope_id FROM role_assignments given
  ${permission ? `JOIN role_permissions held ON held.role_id = given.role_id AND held.permission = ${permission}` : ''}
  WHERE given.organization_id = ?1 AND given.principal_id IN (${principals}) AND ${current('given')}`

const reaches = (resource: string, principals: string, permission?: string) => `EXISTS (SELECT 1 FROM resource_scopes reached
  WHERE reached.organization_id = ?1 AND reached.resource_id = ${resource} AND reached.scope_id IN (${scopesOf(principals, permission)}))`

const holds = (permission: string | undefined, resource: string) =>
  `(${reaches(resource, person, permission)} AND (${inPerson} OR ${reaches(resource, agent, permission)}))`

/**
 * SQL that is true while the session may use `permission` on `resource`, a SQL expression for its id: a column of a list,
 * or a parameter in the condition of a write. What the permission needs is checked on the same resource.
 */
export const allowed = (permission: Permission, resource: string) =>
  `(${permissionsNeeded(permission).map(needed => holds(literal(needed), resource)).join(' AND ')})`

/** SQL that is true while the session holds any role that reaches `resource`: enough to know that it exists. */
export const knows = (resource: string) => holds(undefined, resource)

/** SQL that is true while the session is live, whatever organization it asks about. */
export const signedIn = `EXISTS (SELECT 1 FROM sessions live JOIN accounts holder ON holder.id = live.account_id AND holder.status = 'active'
  WHERE live.token_digest = ?2 AND live.expires_at > ${sqlNow})`

/** SQL for the id of the member behind the session; null when it is nobody's here. */
export const actingMember = `(SELECT member_id FROM (${actor}))`
/** SQL for the agent the member acts through; null when they act in person. */
export const actingAgent = `(SELECT agent_id FROM (${actor}))`

/** Whom member `member` (a SQL expression) holds roles as: themself and their groups. What everyone holds is not theirs alone. */
const principalsOf = (member: string) => `SELECT ${member} UNION ALL SELECT theirs.group_id FROM group_members theirs WHERE theirs.organization_id = ?1 AND theirs.member_id = ${member}`
const staffPermissions = (Object.keys(permissions) as Permission[]).filter(permission => permissions[permission].class === 'staff').map(literal).join(', ')

/**
 * SQL that is true while the session could itself give what `principals` hold, wherever they hold it: of each role that
 * holds a staff permission, its staff permissions, or `whole` everything in it.
 */
const couldGive = (principals: string, whole: boolean) => `NOT EXISTS (SELECT 1 FROM role_assignments beyond
  JOIN role_permissions part ON part.role_id = beyond.role_id
  WHERE beyond.organization_id = ?1 AND beyond.principal_id IN (${principals}) AND ${current('beyond')}
    AND ${whole ? `beyond.role_id IN (SELECT role_id FROM role_permissions WHERE permission IN (${staffPermissions}))` : `part.permission IN (${staffPermissions})`}
    AND NOT (${allowed('access.assign', 'beyond.scope_id')} AND ${holds('part.permission', 'beyond.scope_id')}))`

/**
 * SQL that is true while the session may manage member `member`: someone else, who holds no staff permission it could not
 * give them itself.
 */
export const mayManage = (member: string) => `(${member} <> ${actingMember} AND ${couldGive(principalsOf(member), false)})`

/** SQL that is true while the session may add someone to group `group`, and so give them its roles. */
export const mayEnrol = (group: string) => `(${allowed('groups.members.write', group)} AND ${couldGive(`SELECT ${group}`, true)})`

/** SQL that is true while member `member` of organization `organization` is its only active owner. */
export const lastOwner = (organization: string, member: string) => `(
  EXISTS (SELECT 1 FROM role_assignments own WHERE own.organization_id = ${organization} AND own.principal_id = ${member} AND own.role_id = 'owner')
  AND NOT EXISTS (SELECT 1 FROM role_assignments peer JOIN memberships owner ON owner.organization_id = peer.organization_id AND owner.id = peer.principal_id AND owner.status = 'active'
    WHERE peer.organization_id = ${organization} AND peer.role_id = 'owner' AND peer.principal_id <> ${member}))`

/** Rows of (resource_id, permission) the session holds on the resources of `resources`, a SQL list; needs are for the caller to apply. */
export const heldOn = (resources: string) => {
  const held = (principals: string) => `SELECT reached.resource_id, held.permission FROM resource_scopes reached
    JOIN role_assignments given ON given.organization_id = ?1 AND given.scope_id = reached.scope_id AND given.principal_id IN (${principals})
      AND ${current('given')}
    JOIN role_permissions held ON held.role_id = given.role_id
    WHERE reached.organization_id = ?1 AND reached.resource_id IN (${resources})`
  return `SELECT resource_id, permission FROM (${held(person)}) WHERE ${inPerson} OR (resource_id, permission) IN (${held(agent)})`
}

/** Each permission the member holds anywhere in the organization's own content, groups or settings; for what an interface offers, never to decide. */
export const heldAnywhere = `SELECT DISTINCT held.permission FROM role_assignments given JOIN role_permissions held ON held.role_id = given.role_id
  WHERE given.organization_id = ?1 AND given.principal_id IN (${person}) AND ${current('given')}`
