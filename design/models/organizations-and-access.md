# Organizations and access

**Status: design, not built.** Built in phase 1. Part of the [models](README.md). Design: [Organizations](../platform/organizations.md), [Access](../platform/access.md).

## Tables

```mermaid
erDiagram
  accounts ||--o{ sessions : has
  accounts |o--o{ memberships : "attached to"
  organizations ||--|| resources : "is a"
  memberships ||--|| resources : "space is a"
  groups ||--|| resources : "is a"
  agent_connections ||--|| resources : "is a"
  sessions |o--o| agent_connections : "acts through"
  memberships ||--o{ group_members : in
  groups ||--o{ group_members : has
  resources ||--o{ resource_scopes : "itself and ancestors"
  resources ||--o{ role_assignments : "principal"
  resources ||--o{ role_assignments : "scope"
  roles ||--o{ role_assignments : given
  roles ||--o{ role_permissions : contains
```

| Table | One row for | Points to note |
| --- | --- | --- |
| `accounts` | A person's sign-in | `operator` marks who runs the platform |
| `memberships` | A person in an organization | No account while `invited`. Its id is also its personal space's |
| `invitation_links`, `recovery_links` | A one-time link | One names a membership, the other an account |
| `groups`, `group_members` | A group, and who is in it | |
| `resources` | Anything that can hold or be given access | Only the organization and personal spaces have no parent |
| `resource_scopes` | A resource with itself or an ancestor | Written only by triggers |
| `roles`, `role_permissions` | A role and what it contains | Built-in roles belong to no organization, and the schema creates them. A role's kind says who may hold it: general, personal, board or agent |
| `role_assignments` | A role given to a principal at a scope | A trigger refuses another organization's role, and a role whose kind does not fit the principal and scope |
| `agent_connections` | A connected agent | A resource beneath its person's space. Its session goes with it |

## Types

```ts
import type { Locale } from '@testready/shared'

export type ResourceKind = 'organization' | 'group' | 'space' | 'agent'
  | 'collection' | 'set' | 'exam' | 'material' | 'learning' | 'module' | 'lecture' | 'board'
export type PrincipalKind = Extract<ResourceKind, 'organization' | 'group' | 'space' | 'agent'>
export type PermissionClass = 'learner' | 'staff' | 'personal'

/** The one catalogue of permissions: what each belongs to, and where it can be given. */
export interface PermissionEntry { class: PermissionClass; scopes: readonly ResourceKind[]; needs?: readonly string[] }
export const permissions = {
  'content.discover': { class: 'learner', scopes: ['organization', 'collection', 'learning', 'module', 'lecture', 'set', 'exam'] },
  'learning.view': { class: 'learner', scopes: ['organization', 'collection', 'learning', 'module', 'lecture', 'material'] },
  'content.write': { class: 'staff', scopes: ['organization', 'collection', 'learning'], needs: ['content.read'] },
  'board.edit': { class: 'personal', scopes: ['space', 'board'], needs: ['board.view'] },
  // … the rest of the table in access.md
} as const satisfies Record<string, PermissionEntry>
export type Permission = keyof typeof permissions

export type MembershipStatus = 'invited' | 'active' | 'suspended'
export interface Member { id: string; name: string; email: string | null; status: MembershipStatus; revision: number }
export type RoleKind = 'general' | 'personal' | 'board' | 'agent'
export interface Role { id: string; name: string; kind: RoleKind; builtIn: boolean; permissions: Permission[]; revision: number }
export interface Assignment { principal: { id: string; kind: PrincipalKind; name: string }; scope: { id: string; kind: ResourceKind; name: string }; roleId: string; expiresAt: number | null }

/** Why a member can or cannot do something: the assignments that allow it, or the first thing that stops it. */
export type AccessExplanation =
  | { allowed: true; through: Assignment[] }
  | { allowed: false; because: 'membership' | 'no_role' | 'agent' | 'publication' | 'exam_only' | 'archived' | 'place' | 'sharing' | 'assessment' }

/** What the app learns when it opens an organization. */
export interface OrganizationSession {
  organization: { id: string; slug: string; name: string }
  member: Pick<Member, 'id' | 'name'>
  /** Permissions held at the organization, and whether any are held elsewhere: enough to build the navigation. */
  held: Permission[]; heldSomewhere: Permission[]
  locales: { enabled: Locale[]; default: Locale; content: Locale }
}
```

## The access rule

`?1` is the organization, `?2` the session's digest, `?3` the permission and `?4` the resource.

```sql
WITH actor AS (
  SELECT m.organization_id, m.id AS member_id, agent.id AS agent_id
  FROM sessions s
  JOIN accounts a ON a.id = s.account_id AND a.status = 'active'
  JOIN memberships m ON m.account_id = a.id AND m.organization_id = ?1 AND m.status = 'active'
  JOIN organizations o ON o.id = m.organization_id AND o.status = 'active'
  LEFT JOIN agent_connections agent ON agent.session_digest = s.token_digest
  WHERE s.token_digest = ?2 AND s.expires_at > CAST(unixepoch('subsec') * 1000 AS INTEGER)
    AND CASE s.agent WHEN 0 THEN agent.id IS NULL ELSE agent.organization_id = m.organization_id END),
principals AS (
  SELECT 'person' AS side, member_id AS id FROM actor
  UNION ALL SELECT 'person', organization_id FROM actor
  UNION ALL SELECT 'person', g.group_id FROM actor JOIN group_members g
    ON g.organization_id = actor.organization_id AND g.member_id = actor.member_id
  UNION ALL SELECT 'agent', agent_id FROM actor WHERE agent_id IS NOT NULL),
granted AS MATERIALIZED (
  SELECT DISTINCT principals.side, given.scope_id
  FROM principals
  JOIN role_assignments given ON given.organization_id = ?1 AND given.principal_id = principals.id
  JOIN role_permissions p ON p.role_id = given.role_id AND p.permission = ?3
  WHERE given.expires_at IS NULL OR given.expires_at > CAST(unixepoch('subsec') * 1000 AS INTEGER))
SELECT EXISTS (SELECT 1 FROM actor)
  AND EXISTS (SELECT 1 FROM resource_scopes s JOIN granted ON granted.scope_id = s.scope_id AND granted.side = 'person'
    WHERE s.organization_id = ?1 AND s.resource_id = ?4)
  AND ((SELECT agent_id FROM actor) IS NULL
    OR EXISTS (SELECT 1 FROM resource_scopes s JOIN granted ON granted.scope_id = s.scope_id AND granted.side = 'agent'
      WHERE s.organization_id = ?1 AND s.resource_id = ?4)) AS allowed
```

- **The agent is found from the session,** so its ceiling cannot be forgotten. An agent's session is marked for good. It counts for nothing in another organization, and for nothing anywhere once its connection is gone.
- **Routes for one's own account** (passkeys, linked identities, sessions, export) refuse a marked session outright.
- **Every condition is in the same statement:** a live session, an active account, membership and organization, and roles that have not expired.
- A list replaces `?4` with the listed row and starts from `granted`. The largest single check in the tests read 59 rows.
- **A permission with prerequisites** (`needs` in the catalogue) is checked with them: `authorize`, `readable` and `guard` repeat the rule for each, on the same resource.

## Classes

```mermaid
classDiagram
  class AccessModule {
    +authorize(permission, resource) Decision
    +readable(permission, alias) SQL
    +guard(permission, resource) SQL
    +capabilities(resources)
    +explain(member, permission, resource)
    +examRunning() SQL
  }
  class AccessRepository {
    +assignmentsAt(scope, cursor)
    +assignmentsOf(member)
    +assign(principal, scope, role, expiresAt)
    +unassign(principal, scope, role)
    +saveRole(role)
  }
  class PeopleRepository {
    +members(cursor)
    +invite(name, email, groups)
    +setStatus(member, status)
    +issueRecovery(member)
    +remove(member)
  }
  class GroupRepository {
    +save(group)
    +addMember(group, member)
    +removeMember(group, member)
  }
  class AgentConnections {
    +connect(client, choices)
    +disconnect(agent)
  }
  class OrganizationDirectory {
    <<operators>>
    +create(name, slug, limits, firstOwner)
    +setStatus(organization, status)
    +setLimits(organization, limits)
    +close(organization)
  }
  AccessRepository ..> AccessModule
  PeopleRepository ..> AccessModule
  GroupRepository ..> AccessModule
```

```ts
export type Decision = { allowed: true } | { allowed: false; status: 401 | 403 | 404 }
/** SQL with the arguments it adds after the statement's own, each written in the text as `:name`. */
export interface AccessSql { sql: string; args: Record<string, string> }

export interface AccessModule {
  authorize(permission: Permission, resource: string): Promise<Decision>
  readable(permission: Permission, alias: string): AccessSql
  guard(permission: Permission, resource: string): AccessSql
  capabilities(resources: readonly string[]): Promise<Map<string, Permission[]>>
  explain(member: string, permission: Permission, resource: string): Promise<AccessExplanation>
  /** Whether the session's member has a timed exam running, which pauses every tutor and agent. */
  examRunning(): AccessSql
}
```

## Rules, and where each is kept

| Rule | Kept by |
| --- | --- |
| Rows of two organizations never meet | Foreign keys that include `organization_id` |
| A custom role stays in its organization | A trigger |
| Giving a role needs every permission in it, or only learner permissions with `content.audience.write` | The `assign` statement |
| Joining a group with a staff role needs the right to assign that role | The `addMember` and `invite` statements |
| The group new members join by registering holds learner roles only | The statements that choose that group and that give a group a role |
| Owner is given to a person, directly, at the organization and without an end | A trigger |
| The last Owner stays | The `unassign`, `setStatus` and `remove` statements, which count active members with that role |
| An agent holds only agent roles, and nobody else does | A trigger |
| A record sits where its resource says | Triggers on each record, and on `resources` |
| An invited membership has no account | A check on the table |
| One membership for each account and organization | A unique key |
