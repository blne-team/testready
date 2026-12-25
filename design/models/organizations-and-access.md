# Organizations and access

**Status: being built in phase 1.** Built and tested: the [permission catalogue](../../packages/shared/src/access/permissions.ts), the [access rule](../../workers/src/access/sql/rule.ts), sessions and routes of an organization ([access/](../../workers/src/access/)), signing in and links ([sign-in/](../../workers/src/sign-in/)), [members](../../workers/src/management/people/members.ts), [groups](../../workers/src/management/people/groups.ts) and [roles](../../workers/src/management/people/roles.ts). Connecting agents comes with MCP. Design: [Organizations](../platform/organizations.md), [Access](../platform/access.md).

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
| `resource_scopes` | A resource with itself or an ancestor, and what the [openings](../platform/opening-content.md) between them mean | Written only by triggers |
| `role_opens` | What a role gives a learner, by whether an item is free or only for people given it | Written only by triggers |
| `access_requests` | What a member asks to be given | Waits until it is declined, and goes once the item opens for them |
| `roles`, `role_permissions` | A role and what it contains | Built-in roles belong to no organization, and the schema creates them. A role's kind says how it is given: general roles by staff, and by a person to their agent, a personal one with a space, and a board's by sharing it |
| `role_assignments` | A role given to a principal at a scope | A trigger refuses another organization's role, and a role whose kind does not fit the principal and scope |
| `agent_connections` | A connected agent | A resource beneath its person's space. Its session goes with it. `unlimited` when it may do all its person may; otherwise it holds roles |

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
export type RoleKind = 'general' | 'personal' | 'board'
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

`?1` is the organization and `?2` the session's digest in every statement. The rule is one SQL condition, `allowed(permission, resource)`, written in [rule.ts](../../workers/src/access/sql/rule.ts). The resource is an SQL expression: a column of a list, or a parameter. In outline:

```sql
EXISTS (SELECT 1 FROM resource_scopes reached WHERE reached.organization_id = ?1 AND reached.resource_id = <resource>
  AND reached.scope_id IN (<scopes where the member, everyone or one of their groups holds the permission now>))
AND (<the session is not an agent's, or the agent may do all its person may>
  OR EXISTS (<the same for the scopes where the agent holds it>))
```

For a learner's permission, the pair of the scope and the row's state is looked for among the scopes and states that `role_opens` has for their roles, so an item's [opening](../platform/opening-content.md) is part of the same lookup.

SQLite finds the scopes once for a statement, so a list and a single check use the same condition. A page of 51 out of 1,500 practice sets read 503 rows, and one check 48.

- **The permission is written into the SQL,** not bound. It is a name from the typed catalogue and never comes from a request.
- **The agent is found from the session,** so its ceiling cannot be forgotten. An agent's session is marked for good. It counts for nothing in another organization, and for nothing anywhere once its connection is gone.
- **Routes for one's own account** (passkeys, linked identities, sessions, export) refuse a marked session outright.
- **Every condition is in the same statement:** a live session, an active account, membership and organization, and roles that have not expired.
- **A permission with prerequisites** (`needs` in the catalogue) is checked with them: `allowed` repeats the rule for each, on the same resource.

## Classes

```mermaid
classDiagram
  class AccessModule {
    +authorize(scope, permission, resource) Decision
    +allowed(permission, resource) SQL
    +capabilities(scope, resources)
    +explain(member, permission, resource)
    +examRunning() SQL
  }
  class AccessRepository {
    +roles()
    +createRole(role)
    +changeRole(id, role, revision)
    +deleteRole(id)
    +at(resource, cursor)
    +of(member, cursor)
    +give(principal, scope, role, expiresAt)
    +take(principal, scope, role)
    +audited(before)
  }
  class MemberRepository {
    +page(query, cursor, status)
    +invite(name, email, groups)
    +setSuspended(member, suspended)
    +recover(member)
    +endSessions(member)
    +remove(member)
  }
  class GroupRepository {
    +page(cursor)
    +create(name)
    +rename(id, name, revision)
    +remove(id)
    +members(id, cursor)
    +add(id, member)
    +take(id, member)
  }
  class AgentConnections {
    +places()
    +connect(organization, client, access)
    +list()
    +disconnect(organization, agent)
    +acting()
  }
  class OrganizationDirectory {
    <<operators>>
    +create(name, slug, limits, firstOwner)
    +setStatus(organization, status)
    +setLimits(organization, limits)
    +close(organization)
  }
  AccessRepository ..> AccessModule
  MemberRepository ..> AccessModule
  GroupRepository ..> AccessModule
```

```ts
export type Decision = { allowed: true } | { allowed: false; status: 401 | 403 | 404 }
/** Before a route does anything. A resource the member holds nothing on is not found. */
export declare function authorize(scope: Scope, permission: Permission, resource: string): Promise<Decision>
/** The rule as an SQL condition, for a list and for a guarded write alike. */
export declare function allowed(permission: Permission, resource: string): string
export declare function capabilities(scope: Scope, resources: readonly string[]): Promise<Map<string, Permission[]>>
export declare function explain(scope: Scope, member: string, permission: Permission, resource: string): Promise<AccessExplanation>
/** An SQL condition: the session's person has a timed exam running, which pauses every tutor and agent. */
export declare const examUnderWay: string
```

## Rules, and where each is kept

| Rule | Kept by |
| --- | --- |
| Rows of two organizations never meet | Foreign keys that include `organization_id` |
| A custom role stays in its organization | A trigger |
| Giving a role needs every permission in it, or only learner permissions with `content.audience.write` | The `give` statement |
| Joining a group with a staff role needs the right to assign that role | `mayEnrol`, in the `add` and `invite` statements |
| The group new members join by registering holds learner roles only | The statements that choose that group and that give a group a role |
| Owner is given to a person, directly, at the organization and without an end | A trigger |
| The last Owner stays | The `take`, `setSuspended` and `remove` statements, and deleting an account, which count active members with that role |
| An agent is given only what its person holds in full, and *Personal* only at their space | `mayLend`, and a trigger |
| A record sits where its resource says | Triggers on each record, and on `resources` |
| An invited membership has no account | A check on the table |
| One membership for each account and organization | A unique key |
