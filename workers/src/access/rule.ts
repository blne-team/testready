import { permissions, permissionsNeeded, personalRole, type Permission } from '@testready/shared'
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
    AND CASE session.agent WHEN 0 THEN agent.id IS NULL
      ELSE agent.organization_id = member.organization_id AND (SELECT agents FROM organization_settings WHERE organization_id = ?1) = 1 END`

/** Whose roles count for the person: their own, everyone's in the organization, and their groups'. */
const person = `WITH actor AS (${actor})
  SELECT member_id FROM actor UNION ALL SELECT ?1 FROM actor
  UNION ALL SELECT joined.group_id FROM actor JOIN group_members joined ON joined.organization_id = ?1 AND joined.member_id = actor.member_id`
/**
 * The agent, whose own roles limit what it may do for the person, unless it may do all they may (`unlimited`). Its roles are
 * only ever asked beside the person's, who are found through a live session, so this looks no further than the connection.
 */
const agent = 'SELECT acting.id FROM agent_connections acting WHERE acting.session_digest = ?2 AND acting.organization_id = ?1'
/** The session is not an agent's. An agent's session stays marked, so it never counts as its person's own. */
export const inPerson = 'NOT EXISTS (SELECT 1 FROM sessions marked WHERE marked.token_digest = ?2 AND marked.agent = 1)'
/** No roles of an agent's own limit the session: the person acts themself, or through an agent that may do all they may. */
const unlimited = `NOT EXISTS (SELECT 1 FROM sessions marked LEFT JOIN agent_connections whole ON whole.session_digest = marked.token_digest
  WHERE marked.token_digest = ?2 AND marked.agent = 1 AND IFNULL(whole.unlimited, 0) = 0)`

const literal = (permission: Permission) => `'${permission}'`
const staffPermissions = (Object.keys(permissions) as Permission[]).filter(permission => permissions[permission].class === 'staff').map(literal).join(', ')
/** SQL that is true while permission `permission` (a SQL expression) is one of staff. */
export const staffPermission = (permission: string) => `${permission} IN (${staffPermissions})`
/** The role assignment `given` (a row alias) has not ended. */
const current = (given: string) => `(${given}.expires_at IS NULL OR ${given}.expires_at > ${sqlNow})`

/** The scopes where `principals` hold a role now, with `permission` (a SQL expression) in it when one is named. */
const scopesOf = (principals: string, permission?: string) => `SELECT given.scope_id FROM role_assignments given
  ${permission ? `JOIN role_permissions held ON held.role_id = given.role_id AND held.permission = ${permission}` : ''}
  WHERE given.organization_id = ?1 AND given.principal_id IN (${principals}) AND ${current('given')}`

/** A learner's permissions depend on the opening of the item too; those of staff and of one's own space on the role alone. */
const byOpening = (permission: Permission) => permissions[permission].class === 'learner'
/** How a resource and a place it is in, the row `reached`, stand to each other by the resource's opening, as `role_opens` has it. */
const state = '(reached.closed > 0) * 2 + reached.free'
/** Rows of (scope_id, permission, state): where `principals` hold a role now that gives any of the learner's permissions `asked`, and in which states. */
const giving = (principals: string, asked: readonly Permission[]) => `SELECT given.scope_id, opens.permission, opens.state FROM role_assignments given
  JOIN role_opens opens ON opens.role_id = given.role_id AND opens.permission IN (${asked.map(literal).join(', ')})
  WHERE given.organization_id = ?1 AND given.principal_id IN (${principals}) AND ${current('given')}`

const reaches = (resource: string, condition: string) => `EXISTS (SELECT 1 FROM resource_scopes reached
  WHERE reached.organization_id = ?1 AND reached.resource_id = ${resource} AND ${condition})`
const given = (principals: string, permission?: string) => `reached.scope_id IN (${scopesOf(principals, permission)})`
const openedTo = (principals: string, permission: Permission) =>
  byOpening(permission) ? `(reached.scope_id, ${state}) IN (${giving(principals, [permission]).replace('opens.permission, ', '')})` : given(principals, literal(permission))
/**
 * SQL that is true unless an agent acts and the organization keeps agents from `permission` (a SQL expression): from any of
 * staff's that is not in the role it names, if it names one.
 */
const lentToAgents = (permission: string) => `NOT EXISTS (SELECT 1 FROM sessions marked CROSS JOIN organization_settings most ON most.organization_id = ?1 AND most.agent_role_id IS NOT NULL
  WHERE marked.token_digest = ?2 AND marked.agent = 1 AND ${staffPermission(permission)} AND ${permission} NOT IN (SELECT permission FROM role_permissions WHERE role_id = most.agent_role_id))`
/**
 * SQL that is true where `condition` holds for the person, and for the agent they act through, if any, unless it may do all
 * they may. D1 allows a statement little depth, so this adds none.
 */
const both = (resource: string, condition: (principals: string) => string, limit = '') =>
  `(${reaches(resource, condition(person))} AND (${unlimited} OR ${reaches(resource, condition(agent))})${limit && ` AND ${limit}`})`

/** SQL that is true where the session holds roles with `permission`, a SQL expression, whatever the opening of `resource`: to know what it may give. */
const holds = (permission: string | undefined, resource: string) => both(resource, principals => given(principals, permission), permission && lentToAgents(permission))

/**
 * SQL that is true while the session may use `permission` on `resource`, a SQL expression for its id: a column of a list,
 * or a parameter in the condition of a write. What the permission needs is checked on the same resource.
 */
export const allowed = (permission: Permission, resource: string) =>
  `(${permissionsNeeded(permission).map(needed => both(resource, principals => openedTo(principals, needed), permissions[needed].class === 'staff' ? lentToAgents(literal(needed)) : '')).join(' AND ')})`

/**
 * SQL that is true while the person behind the session may use `permission` on `resource`, whatever the agent they act
 * through may do: for a condition on the person beside the permission that is checked (`allowed`).
 */
export const personMay = (permission: Permission, resource: string) =>
  `(${permissionsNeeded(permission).map(needed => reaches(resource, openedTo(person, needed))).join(' AND ')})`

/** SQL that is true while the session holds any role that reaches `resource`: enough to know that it exists. */
export const knows = (resource: string) => holds(undefined, resource)

/**
 * Rows of (scope_id, permission, state) as `giving` has them, of the person behind the session. A statement about many
 * resources reads this once, as its table `holdings`, and asks `heldAt` of each, where `personMay` would find the person's
 * roles again every time. It knows nothing of an agent's roles, so an agent finds it empty. None of `asked` may need another
 * permission.
 */
export const holdings = (asked: readonly Permission[]) => {
  if (asked.some(permission => permissionsNeeded(permission).length > 1)) throw new Error('A permission that needs another is asked with personMay')
  return `${giving(person, asked)} AND ${inPerson}`
}
/** SQL that is true where `holdings` has `permission` for `resource`, at it or above it. */
export const heldAt = (permission: Permission, resource: string) => reaches(resource, `(reached.scope_id, ${state}) IN (SELECT scope_id, state FROM holdings WHERE permission = ${literal(permission)})`)
/** SQL that is true where `place`, or something in it, is free by an opening of its own. */
export const freeInside = (place: string) => `EXISTS (SELECT 1 FROM resource_scopes inside INDEXED BY resource_scopes_opening WHERE inside.organization_id = ?1 AND inside.scope_id = ${place} AND inside.opening = 'free')`
/** The ids of the places `scopes` selects, each with every place it is in. */
export const placesOf = (scopes: string) => `SELECT above.scope_id FROM resource_scopes above WHERE above.organization_id = ?1 AND above.resource_id IN (${scopes})`
/** SQL that is true where something in `place` may open by itself, with `permission`: it is free, or the person or their agent holds a role there. What is in the many places without any need not be asked about. */
export const mayOpenInside = (permission: Permission, place: string) => `(${freeInside(place)} OR ${place} IN (${placesOf(scopesOf(person, literal(permission)))}) OR ${place} IN (${placesOf(scopesOf(agent, literal(permission)))}))`

/** SQL that is true while the session is live, whatever organization it asks about. */
export const signedIn = `EXISTS (SELECT 1 FROM sessions live JOIN accounts holder ON holder.id = live.account_id AND holder.status = 'active'
  WHERE live.token_digest = ?2 AND live.expires_at > ${sqlNow})`

/** SQL for the id of the member behind the session; null when it is nobody's here. */
export const actingMember = `(SELECT member_id FROM (${actor}))`
/** SQL for the agent the member acts through; null when they act in person. */
export const actingAgent = `(SELECT agent_id FROM (${actor}))`

/** Whom member `member` (a SQL expression) holds roles as: themself and their groups. What everyone holds is not theirs alone. */
export const holdersOf = (member: string) => `SELECT ${member} UNION ALL SELECT theirs.group_id FROM group_members theirs WHERE theirs.organization_id = ?1 AND theirs.member_id = ${member}`
/**
 * Rows of (scope_id, group_id) where member `member` holds one of `held` in particular: themself, when `group_id` is null,
 * or through a group of theirs.
 */
export const givenTo = (member: string, held: readonly Permission[]) => `SELECT DISTINCT given.scope_id, NULLIF(given.principal_id, ${member}) AS group_id FROM role_assignments given
  JOIN role_permissions part ON part.role_id = given.role_id AND part.permission IN (${held.map(literal).join(', ')})
  WHERE given.organization_id = ?1 AND given.principal_id IN (${holdersOf(member)}) AND ${current('given')}`
const learnerPermissions = (Object.keys(permissions) as Permission[]).filter(byOpening).map(literal).join(', ')
/** SQL that is true while member `member` (a SQL expression) may use the learner's permission `permission` on `resource`, whoever asks. */
export const memberMay = (member: string, permission: Permission, resource: string) => reaches(resource, openedTo(`${holdersOf(member)} UNION ALL SELECT ?1`, permission))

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
export const mayManage = (member: string) => `(${member} <> ${actingMember} AND ${couldGive(holdersOf(member), false)})`

/** SQL that is true while role `role` (a SQL expression) holds nothing but learner permissions. */
export const learnerRole = (role: string) => `NOT EXISTS (SELECT 1 FROM role_permissions WHERE role_id = ${role} AND permission IN (${staffPermissions}))`

/**
 * SQL that is true while the session may give role `role` at `scope`, or take it away: it may assign roles there and holds
 * everything in the role there itself, or it may decide who learns there and the role is a learner's.
 */
export const mayGive = (role: string, scope: string) => `((${allowed('access.assign', scope)}
    AND NOT EXISTS (SELECT 1 FROM role_permissions part WHERE part.role_id = ${role} AND NOT ${holds('part.permission', scope)}))
  OR (${allowed('content.audience.write', scope)} AND ${learnerRole(role)}))`

/**
 * SQL that is true while the person may give their agent role `role` at `scope`: one staff can give, all of which they hold
 * there themself, or the role of their own space there. Being an owner is a person's.
 */
export const mayLend = (role: string, scope: string) => `(${inPerson} AND CASE (SELECT kind FROM roles WHERE id = ${role} AND (organization_id IS NULL OR organization_id = ?1))
  WHEN 'personal' THEN ${scope} = ${actingMember}
  WHEN 'general' THEN ${role} <> 'owner' AND ${knows(scope)} AND ${scope} NOT IN (SELECT id FROM resources WHERE organization_id = ?1 AND kind IN ('space', 'board', 'agent'))
    AND NOT EXISTS (SELECT 1 FROM role_permissions part WHERE part.role_id = ${role} AND NOT ${holds('part.permission', scope)}) END)`

/** SQL that is true while the session holds permission `permission` (a SQL expression) at `scope` and may assign roles there. */
export const mayAdd = (permission: string, scope: string) => `(${allowed('access.assign', scope)} AND ${holds(permission, scope)})`

/** SQL that is true while the session may add someone to group `group`, and so give them its roles. */
export const mayEnrol = (group: string) => `(${allowed('groups.members.write', group)} AND ${couldGive(`SELECT ${group}`, true)})`

/** SQL that is true while member `member` of organization `organization` is its only active owner. */
export const lastOwner = (organization: string, member: string) => `(
  EXISTS (SELECT 1 FROM role_assignments own WHERE own.organization_id = ${organization} AND own.principal_id = ${member} AND own.role_id = 'owner')
  AND NOT EXISTS (SELECT 1 FROM role_assignments peer JOIN memberships owner ON owner.organization_id = peer.organization_id AND owner.id = peer.principal_id AND owner.status = 'active'
    WHERE peer.organization_id = ${organization} AND peer.role_id = 'owner' AND peer.principal_id <> ${member}))`

/** SQL for how many active members can study or practise at `scope`: through their own roles, their groups' or everyone's. */
export const learnersAt = (scope: string) => {
  const active = "SELECT id FROM memberships WHERE organization_id = ?1 AND status = 'active'"
  const principals = `SELECT given.principal_id FROM resource_scopes reached JOIN role_assignments given ON given.organization_id = ?1 AND given.scope_id = reached.scope_id AND ${current('given')}
    JOIN role_opens opens ON opens.role_id = given.role_id AND opens.permission IN ('learning.view', 'practice.view') AND opens.state = ${state}
    WHERE reached.organization_id = ?1 AND reached.resource_id = ${scope}`
  return `(SELECT COUNT(*) FROM (${active}) learner WHERE ?1 IN (${principals}) OR learner.id IN (${principals})
    OR learner.id IN (SELECT member_id FROM group_members WHERE organization_id = ?1 AND group_id IN (${principals})))`
}

/** Rows of (resource_id, permission) the session holds on the resources of `resources`, a SQL list; needs are for the caller to apply. */
export const heldOn = (resources: string) => {
  const roles = (principals: string, held: string) => `SELECT DISTINCT reached.resource_id, held.permission FROM resource_scopes reached
    JOIN role_assignments given ON given.organization_id = ?1 AND given.scope_id = reached.scope_id AND given.principal_id IN (${principals})
      AND ${current('given')}
    JOIN ${held} WHERE reached.organization_id = ?1 AND reached.resource_id IN (${resources})`
  const held = (principals: string) => `${roles(principals, `role_permissions held ON held.role_id = given.role_id AND held.permission NOT IN (${learnerPermissions})`)}
    UNION ALL ${roles(principals, `role_opens held ON held.role_id = given.role_id AND held.state = ${state}`)}`
  return `SELECT resource_id, permission FROM (${held(person)}) WHERE (${unlimited} OR (resource_id, permission) IN (${held(agent)})) AND ${lentToAgents('permission')}`
}

/** The permissions the member was given anywhere in the organization, beside those everyone has in their own space; for what an interface offers, never to decide. */
export const heldAnywhere = (() => {
  const held = (principals: string) => `SELECT held.permission FROM role_assignments given JOIN roles role ON role.id = given.role_id AND role.kind = 'general'
    JOIN role_permissions held ON held.role_id = given.role_id WHERE given.organization_id = ?1 AND given.principal_id IN (${principals}) AND ${current('given')}`
  // An agent let into its person's own space makes learnings there, and keeps materials, where the person may.
  const own = `EXISTS (SELECT 1 FROM role_assignments given WHERE given.organization_id = ?1 AND given.principal_id IN (${agent}) AND given.role_id = '${personalRole}' AND ${current('given')})`
  return `SELECT DISTINCT permission FROM (${held(person)}) WHERE (${unlimited} OR permission IN (${held(agent)}) OR (permission IN ('learning.create', 'learning.view') AND ${own})) AND ${lentToAgents('permission')}`
})()
