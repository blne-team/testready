# Access

**Status: being built in phase 1.** The rule, roles, groups, giving access and the audit log are built in the Worker, on a branch. The conditions on content and exams are built too; those on boards come with them. Agents connect to an organization and pause during an exam; the tutor's pause comes with its move. The pages of people, groups and roles are built, and a place's own Access page and *Explain* are not. Part of the [platform redesign](../platform-redesign.md). It will replace the access model in [authorization.md](../authorization.md), whose rules on sessions, passkeys and one-time links stay except where [Organizations](organizations.md) changes them.

One question covers every check: **may this member do this, here?** One module answers it, from one kind of record, with one SQL rule.

## The model

RBAC decides who gets what, and where. A fixed list of attribute conditions narrows it.

```mermaid
flowchart LR
  subgraph who[Principal]
    m[Member]
    g[Group]
    e[Everyone in the<br/>organization]
    a[Connected agent]
  end
  who --> RA[Role assignment<br/>optional expiry]
  R[Role] --> RA
  RA --> S[Scope]
  R --- P[Permissions]
  RA --> C{Conditions}
  C -->|hold| Y[Allowed]
  C -->|fail| N[Refused]
```

- **Principal:** who receives the role.
- **Role:** a named set of permissions. An organization can add its own roles to the built-in ones.
- **Scope:** where it applies. That includes the scope itself and everything beneath it.
- **Grants only add.** There are no deny rules. An item only for people given it is not one: it keeps out what roles above it give, for everyone alike ([opening content](opening-content.md)). "Why can they see this?" is answered by listing assignments. To take access away, remove an assignment.

## Scopes

```mermaid
flowchart TD
  O[Organization] --> G[Group]
  O --> C[Collection]
  C --> L[Learning]
  L --> M[Module]
  M --> LE[Lecture]
  C --> PS[Practice set]
  C --> X[Exam]
  C --> MA[Material]
  SP[Personal space<br/>one per member, outside<br/>the organization's scope] --> B[Board]
  SP --> OL[Own learning]
  SP --> OM[Own material]
```

Everything in this picture is a row in one table, `resources`, with its parent. That includes the organization, groups and personal spaces, so one rule answers questions about people, settings and content alike. A second table lists each row with itself and all its ancestors, so a check is one lookup at any depth. Database triggers maintain it when something is added or moved. Deleting works through the [same table](../models/README.md#deleting).

- **A personal space has no parent.** It is created with the membership, and only its member holds a role there. An Owner role at the organization does not reach it.
- **A lecture's parent is the module it is published in,** and its learning until then. Moving a draft changes nothing for learners until it is published, as today. Authors hold their roles at the learning or above, so a draft's module never affects them.
- **An own learning is checked in two places.** `personal.view` or `personal.manage` in the member's space opens it. What they may do there (`learning.view`, `learning.boards`, `learning.explain`, `learning.create`) is checked at the collection it was made from.
- **A learning opens** for someone who has `learning.view` on it, or on any published module in it. They then see only the modules they can open. This is how a free preview works.
- **Records are not scopes.** Attempts, answers, conversations and progress carry the member's id and only that member reads them. They cannot be shared by assignment. A learner can still report one tutor turn, which `reports.read` then opens, as today.

## Permissions

Learner permissions keep today's names. They now apply at a scope instead of the whole site.

| Permission | Allows | Can be given at |
| --- | --- | --- |
| **Learner** | | |
| `content.discover` (new) | See that content exists, without opening it | Organization, collection, item |
| `learning.view` | Open learnings, lectures and their materials | Organization, collection, item |
| `learning.boards` | Keep boards and own materials in a learning | Organization, collection, learning |
| `learning.create` | Make own learnings from a collection | Organization, collection |
| `learning.explain` | The tutor in learnings and on boards | Organization, collection, learning |
| `practice.view`, `practice.submit` | See practice sets and exams, and answer them | Organization, collection, item |
| `practice.answers` | See answers and explanations | Organization, collection, item |
| `practice.explain` | The tutor on an answered question | Organization, collection, item |
| `search.view` | Find questions of these practice sets in Search | Organization, collection, item |
| `search.explain` | The tutor in Search, over these collections | Organization, collection |
| `generate.run`, `speech.use`, `images.generate` | Generate questions, use voice, create images | Organization |
| **Content staff** | | |
| `content.read`, `content.write`, `content.publish` | Read drafts and keys, edit, publish and archive. Creating a collection needs `content.write` at the organization | Organization, collection, learning |
| `content.audience.write` | See, give and remove learner roles on this content, say who can open each item, answer requests for it, and edit its note on getting access. It needs no right to read drafts. The holder can look up groups by name, but not their members | Organization, collection |
| `content.tutor.preview` | Try the tutor on a draft guide, which needs `content.read` | Organization, collection, learning |
| **People staff** | | |
| `members.read`, `members.invite`, `members.suspend` | See, invite and suspend members. Inviting includes withdrawing an invitation | Organization |
| `members.recover`, `members.sessions.revoke` | Recovery links and ending sessions, within the [recovery rule](organizations.md#recovering-an-account) | Organization |
| `members.delete` | Delete a membership and its records | Organization |
| `groups.create` | Create groups | Organization |
| `groups.read`, `groups.members.read`, `groups.write`, `groups.members.write` | See, rename and delete a group, and see and change its members | Organization, group |
| `access.read` | See who has which role | Organization, group, collection |
| `access.assign` | Give and remove any role, within the delegation rule | Organization, group, collection |
| `roles.manage` | Define the organization's own roles | Organization |
| **Organization staff** | | |
| `ai.config.read`, `ai.config.write` | AI keys, profiles, media, skills, prompt, group assignments and allowances. Choosing a group also needs `groups.read`, and a member `members.read` | Organization |
| `settings.write`, `limits.write` | Languages and registration, and learner quotas | Organization |
| `audit.view` | Audit history | Organization |
| `privacy.manage`, `reports.read` | Trace retention, and shared tutor turns and lecture feedback | Organization |
| `organization.close` | Close the organization | Organization |
| **Personal space** | | |
| `personal.view`, `personal.manage` | Read, and make and change, own learnings and own materials | Personal space |
| `board.view`, `board.edit`, `board.agents`, `board.share` | See and change a board, use the tutor and agents on it, share it | Personal space, board |

Some staff permissions are renamed. `members.*` replaces `accounts.*`, because staff manage memberships rather than accounts. `access.read` replaces `accounts.grants.read` and `groups.policy.read`. Actions reserved for the owner today get permissions of their own, such as `reports.read` and `limits.write`.

Prerequisites stay as today: for example, `practice.submit` works only together with `practice.view`. The two must hold for the same item, though not from the same assignment.

## Built-in roles

| Role | Usual scope | Contains |
| --- | --- | --- |
| **Owner** | Organization | Every learner and staff permission |
| **Administrator** | Organization | As Owner, without `members.delete`, `privacy.manage`, `reports.read` and `organization.close` |
| **People manager** | Organization | `members.read`, `members.invite`, `members.suspend`, `access.read`, `groups.read`, `groups.members.read`, `groups.members.write` |
| **Account recovery** | Organization | `members.read`, `members.recover`, `members.sessions.revoke` |
| **AI manager** | Organization | `ai.config.read`, `ai.config.write`, `groups.read`, `members.read` |
| **Auditor** | Organization | `audit.view` |
| **Group manager** | Group | `groups.read`, `groups.members.read`, `groups.members.write` |
| **Content manager** | Collection | All five content staff permissions |
| **Author** | Collection or learning | `content.read`, `content.write`, `content.tutor.preview` |
| **Publisher** | Collection or learning | `content.read`, `content.publish` |
| **Learner** | Collection | `content.discover`, `learning.view`, `learning.boards`, `practice.view`, `practice.submit`, `practice.answers` |
| **Learner with tutor** | Collection | As Learner, plus `learning.explain` and `practice.explain` |
| **Practice learner** | Collection | `content.discover`, `practice.view`, `practice.submit` |
| **Preview visitor** | Collection | `content.discover` |
| **Personal** | The member's own space | Everything under *Personal space* above |
| **Board editor**, **Board viewer** | Board | `board.view`, `board.edit` and `board.agents`, or `board.view` alone |

Search, voice, images, generating questions and own learnings are not in a built-in learner role. An organization adds them with a role of its own. The *Personal* role is created with the membership and cannot be removed. Board roles are given only by sharing a board, never on the access pages.

### How today's arrangements look

This table shows how to set up each arrangement in the new model. Existing grants are not carried over.

| Today | Becomes |
| --- | --- |
| A collection's audience is group A | Group A is *Learner* (or another learner role) at that collection |
| Its audience is everyone signed in | Everyone in the organization has a learner role at that collection |
| A free preview | The preview group is *Preview visitor* at the collection, whose free items are [free](opening-content.md) |
| Badge on what is closed | The member can discover the item but lacks what opens its kind: `learning.view` for a learning module, `practice.view` for a practice set or exam |
| A manager delegated one collection | *Author*, *Publisher* or *Content manager* at that collection |
| Group enrollment staff | *Group manager* at that group |
| Audience editors must be able to see every group involved | `content.audience.write` includes looking up group names |
| A learner's daily allowance or quota | Unchanged: a setting, not a permission |

A learning still shows in a free preview only when the visitor can open at least one of its modules. That is a rule of the list, not of access.

**One behaviour changes.** Today a learner can get a feature from one group and the collection from another, and the two combine. In the new model a role applies only where it is assigned.

## Conditions

These are the only attributes the module reads. Each is typed code. Organizations cannot write their own.

| Condition | Rule |
| --- | --- |
| Membership | The session is live, the membership is active and the organization is active. One exception: people can always download their own records while the membership exists |
| Expiry | An assignment past its `expires_at` counts for nothing |
| Publication | Learner permissions reach published content only. Drafts need `content.read`. A lecture announced as coming soon shows its title to those who can discover its module, and never opens |
| Opening | Each item is free, opens by role, or only for people given it ([opening content](opening-content.md)) |
| Exam only | A practice set kept for exams is reached through its exams alone, never through practice, search or the tutor |
| Collection state | Archived collections are closed to learners |
| Place | A lecture's board opens while the person can open that lecture. Any other board, and own materials, need the learning to open for them and `learning.boards` there. A member can remove their own at any time. An own learning opens while its member has `learning.view` at its collection |
| Sharing | A board in someone else's space opens only while the organization allows [shared boards](learning-with-agents.md#several-people-on-one-board) |
| Agent ceiling | A connected agent needs the permission being checked both from the person and from its own roles, unless it may do everything they may, and the organization may keep agents from some of staff's. The other conditions here are checked for the person only |
| Assessment | While a member has a timed exam running, every tutor and connected agent is paused for them in that organization. At an unanswered question stop, the tutor gets the question without its choices or answer |

## How a check runs

```mermaid
flowchart TD
  Q[Permission + item] --> M{Active member of<br/>an active organization?}
  M -->|No| R[Refused]
  M -->|Yes| P[Collect principals:<br/>the member, their groups, everyone]
  P --> H[Scopes where those principals<br/>hold the permission and it has not expired]
  H --> A{Is the item, or an ancestor,<br/>one of those scopes?}
  A -->|No| R
  A -->|Yes| AG{Acting through an agent?}
  AG -->|Yes, and the agent's own<br/>assignment does not reach it| R
  AG -->|No, or it does| C{Conditions hold?}
  C -->|No| R
  C -->|Yes| Y[Allowed]
```

In SQL this is one statement, which begins with the organization and the session. It finds the member, their groups and the agent itself, so no caller can name someone else or forget the agent's limit. [Organizations and access](../models/organizations-and-access.md#the-access-rule) has it in full.

A list applies the same condition to each row it considers. The scopes where the member holds the permission are found once for the statement.

**Not found or not allowed?** If the member holds no permission at all on the item, the answer is `404 not_found`, the same as for an item that does not exist. If they hold some permission there but not this one, it is `403 not_allowed`.

### Tested on a local D1

The rule was run on Miniflare's D1 in throwaway scripts. The data was synthetic, so this shows how the rule behaves and scales, not production latency.

**Cost**, with 40 organizations, 10,000 memberships, 24,400 items and 72,800 scope rows:

| Query | Rows read |
| --- | --- |
| Learner lists a page of 51 practice sets | 779 |
| Learner opens one set | 52 |
| Organization-wide staff list a page | 2,449 through scopes, 171 when the join is skipped |
| Preview visitor lists 60 sets, then finds the 2 they can open | 220, then 45 |
| Expired grant, suspended member or non-member lists a page | 3 to 20, nothing returned |

**Behaviour**, in two scripts, all passed. A complete [target schema](../models/README.md#how-this-was-checked) was then tested the same way:

- Another organization's content is refused, including for a person who belongs to both.
- Foreign keys refuse a member, a parent, a principal or a scope from another organization. A trigger refuses another organization's custom role.
- Organization-wide and group permissions use the same rule as content.
- Learners open the learnings they made and keep boards there. Preview visitors open the free lectures only, with a board on them.
- Access follows content when a lecture changes module or a learning changes collection.
- An organization's Owner cannot reach a member's board. Another member reaches only a board shared with them.
- The rules below on assigning roles, enrolling in groups, managing members, the last Owner and agents hold.

Not tested yet: the publication, collection-state, exam-only and assessment conditions, and the full query of each existing page.

## Giving access to others

There are four ways to give someone access. The write checks each limit in SQL:

| Through | May give |
| --- | --- |
| `access.assign` | A general role whose every permission they hold themselves at that scope, to a member, a group or everyone. Never to an agent, whose roles are its person's to give |
| `content.audience.write` | A role made only of learner permissions, at that content or inside it |
| `board.share` | *Board editor* or *Board viewer* on that board, to a member of the organization |
| The consent page, and Settings | To one's own agent, everything one may do, or roles one holds in full at the place |

**Joining a group gives its roles**, so adding a member is also giving access. Someone with `groups.members.write` can add members only to groups whose roles contain nothing but learner permissions. To add someone to a group with a staff role, they must be able to assign that role. The same holds for inviting someone into a group. The group that newly registered people join may hold learner roles only.

Other rules:

- **Managing a member** means suspending, recovering or changing them. Staff can do it when that member holds no staff permission, or when staff could assign every staff permission the member holds.
- *Owner* is given to a person directly, at the organization and without an end date, never through a group. The last active Owner cannot be removed, suspended or demoted.
- Nobody changes their own assignments, except to leave a role.
- Taking a member out of a group takes its roles away, so it needs the right to give them, except to leave.
- A role is refused where nothing in it applies, such as a learner's role at a group.
- Changing a custom role changes everyone who holds it. The editor shows how many, and the same limit applies to each permission added.

```mermaid
sequenceDiagram
  actor L as Collection lead
  participant W as Worker
  participant D as D1
  L->>W: Make Sam an Author at "Physics"
  W->>D: One batch: insert the assignment if the lead has<br/>access.assign and every Author permission there
  alt Allowed
    D-->>W: Inserted, with its audit entry
    W-->>L: Sam appears in the list
  else Not allowed
    D-->>W: Nothing inserted
    W-->>L: 403 not_allowed
  end
```

## Seeing who has access

![The access page of a collection](figures/access-page.svg)

- **Each collection, group and learning has an Access page.** It lists everyone with a role there, where the role comes from and when it ends.
- **Each member has the reverse view:** every scope they reach, and through which group or role.
- **Explain** answers why someone can or cannot do something, by showing the assignments the rule found or the condition that failed.
- **Audit history** records every change to roles, assignments and groups with the actor, the agent if one acted, and the before and after.

## Agents

**An agent is given roles as people are,** and [agents.md](agents.md) says why and what comes next. A person allows one at the consent page, for one organization they choose, and gives it either

- **everything they may do themself,** which follows them as their roles change, or
- **roles at places:** any role staff can give, where the person holds all of it, or the *Personal* role at their own space, each with a last day if they like. *Personal* covers their own learnings and materials in every course they keep them in, so the agent sees which courses those are.

Every check needs both the agent and its person, so it never reaches more than they do. The person sees all their agents in Settings, with the organization and the roles of each, changes those roles, and ends one there, also while an organization suspends them. Someone in two organizations connects it twice, so that what an agent knows of one is never at hand in the other.

**Who else controls it.** Staff who may end a person's sessions see that person's agents, with their roles if they may see roles, and may disconnect one. The organization's settings say whether members may connect agents at all, and the most of staff's work one may do, as a role: with *Author*, no agent publishes. A person changes that setting, never an agent, and only someone who may change it can add to the role it names. What an agent does as a learner, or in its person's own space, is not limited by it.

**What stays with people** has no tool, and the Worker refuses an agent's session there: answering practice, exams and lesson questions, a person's records and account, inviting, recovering or deleting a member, and closing the organization.

**An agent's roles are its person's affair.** They are not in the lists of who has access, where the person is, and do not keep a role from being deleted. A role gains a permission only by someone who could give that permission everywhere the role is held, by agents too.

**An agent waits while its person has a timed exam running** in that organization: every call answers `403 agents_paused`. This is asked once for each call, before its route does anything.

Its tools are the organization's own calls, and it is offered those its roles can use.

The built-in tutor needs no assignment. It acts only while the person holds the tutor permission for that place, and its tools are fixed in code.

## The module

`workers/src/access/` sits directly above `platform` in the Worker's layers. It is the only code that reads the access tables.

| Function | Used by |
| --- | --- |
| `authorize(permission, item)` | A route, before it does anything |
| `allowed(permission, item)` | A list or search as its filter, and a write as the condition in its batch |
| `capabilities(items)` | A response, to tell the browser which actions to show |

All three are built from the one rule. The TypeScript copy of the decision disappears. The browser shows and hides actions from the capabilities it receives and never decides.

[Its classes and types](../models/organizations-and-access.md#classes) are in the models. Three automated checks keep it that way:

1. A schema test fails if a table has no `organization_id` and is not on the short list of platform tables.
2. A boundary check fails if another module names an access table.
3. A route test calls every route as a member of another organization and expects a refusal.

### What each area of the API will require

| Routes today | Requires |
| --- | --- |
| Practice sets, exams, attempts | `practice.view`, plus `practice.submit` to answer. An attempt must be the member's own. The list of one's past attempts stays available after access ends |
| Learnings, lectures, progress, mistakes | `learning.view` on the learning or a module in it. An own learning: `personal.view`, and `learning.view` at its collection |
| Boards and own materials | `board.*` on the board, or `personal.*` on the material, with the *Place* condition |
| Material text and files | `learning.view` on the material, or `personal.view` for an own one |
| Search, generate, speech | `search.view`, `generate.run`, `speech.use` |
| Tutor conversations | To ask: the place's tutor permission, which is `learning.explain`, `practice.explain` or `search.explain`, and on a board `board.agents`. To read: permission to open the place. To stop a run or delete a conversation: it is one's own |
| Learning authoring | `content.read` or `content.write` on the learning. An own learning needs `personal.manage`, and `learning.create` at its collection |
| Collections, practice-set drafts, exams, materials in the manager workspace | `content.read`, `content.write`, `content.publish` |
| Collection audience and preview | `content.audience.write` |
| Accounts, invitations, status, recovery | The `members.*` permissions |
| Groups and members | The `groups.*` permissions |
| Roles, permissions, delegations | `access.assign`, `roles.manage` |
| AI configuration, skills, trials | `ai.config.read`, `ai.config.write`. A guide trial needs `content.tutor.preview` |
| Languages, registration, limits, quotas | `settings.write`, `limits.write` |
| Retention, tutor reports, lecture feedback, audit | `privacy.manage`, `reports.read`, `audit.view` |
| Sign-in providers, organizations, platform limits | Operator |
| What a signed-out visitor sees of an organization | Nothing: its name, languages and whether it takes registrations are public |
| Account, passkeys, identities, consent, export | A live session, for one's own account or records |

## Why not an authorization product

| Option | Why not |
| --- | --- |
| OpenFGA, SpiceDB | A separate server and a second copy of the data to keep in step. A write could no longer check access in its own D1 batch |
| Cedar | Lists need its policies turned into SQL. The feature that would help, partial evaluation, is [still experimental](https://docs.rs/cedar-policy), and the SQL translation would be ours to write |
| CASL, Casbin | They decide in application memory. SQL would still need its own copy of the rules |

The model itself follows common practice: a principal, a role and a scope, with inheritance downwards, adding up across assignments, as in [Azure RBAC](https://learn.microsoft.com/en-us/azure/role-based-access-control/overview). Revisit the choice if customers need to write policies, or if several services need the same decisions.
