# Pages and the API they need

**Status: design, 24 December 2026. Not built.** What each page is for, what it shows, and so what the API must answer. It leads the API: a call exists because a page, an agent or a script needs it. Part of the [platform redesign](../platform-redesign.md). Who may do what is in [access](access.md).

## Three areas

People come with one of three intentions, and roles already separate them. The header shows the organization, then the areas the person can use at all.

| Area | For | Holds |
| --- | --- | --- |
| **Learn** | Learners | Home, learnings, practice, exams, search |
| **Teach** | Authors and reviewers | Collections with everything in them, and what waits for review |
| **Manage** | Administrators | People, groups, roles, AI, records and the organization's settings |

Today's one manager workspace mixes the last two, so an author meets settings that are not theirs. Operators have a fourth area, **Platform**, outside any organization. A collection's own access belongs to *Teach*: it is part of running the collection.

## The pages

Each opens with one read. Lists longer than a page go on from there.

| Page | The person wants to | The read answers | They can |
| --- | --- | --- | --- |
| **Home** | Go on where they stopped | The lecture and step they left, what waits for them (mistakes to retry, an exam to take or finish, suggestions on their boards), and their learnings with progress | Continue, open one of these, make a learning of their own |
| **A learning** | Choose what to study next | Its modules and lectures with where they are in each, their boards and materials in it, results | Start a lecture, make a board, ask the tutor |
| **A lecture** | Learn it | The lesson's first pages, their place, their board | Answer, draw, ask, send feedback |
| **Collections** | Find what they work on | Each collection's state, and how many reviews wait in it | Open, create |
| **A collection** | See what needs work | State, how many learn here, reviews waiting, a count for each tab, and the open tab's first page | Add content, open it to learners, give access |
| **A learning's editor** | Prepare lectures, alone or with an agent | The syllabus. Each lecture has its state, page count, and who changed it last and through which agent | Order, add, publish several changes at once |
| **A lecture's editor** | Get one lecture right | The draft, what the checks found, and how much narration is missing | Edit, check, narrate, submit or publish |
| **A review** | Decide on what was sent | The version sent, the author's note, and what changed since it was last published or sent back | Publish exactly that version, or send it back with a note |
| **Who has access** | Let the right people in | Everyone with a role here, where it was given and when it ends, and the roles this person may give here | Give, change the end, remove |
| **People** | Find someone | Name, status, groups, and what may be done to them | Invite, open |
| **A person** | Understand and help one person | What they can reach and why, their groups, storage used and allowed, their agents | Give roles, add to groups, change quotas, help them sign in, suspend |
| **A group** | Run a class or a team | Members, the group's roles, its quotas | Add and remove members, give roles |
| **Settings** | Set the organization up | Every section the person may change | Save one section |
| **Platform** | Run the installation | Organizations with their state, owners and use | Create, suspend, invite an owner |

The clickable screens for six of these were drawn first, and the counts, reasons and choices above come from them.

## Rules for the API

1. **One page, one read.** What a page shows as it opens comes in one answer. Requests cost money and a page that fills in piece by piece is slow to use.
2. **Every record says what this person may do with it** (`can`). A button that would be refused is not shown. A list of choices, such as the roles one may give, holds only what will be accepted.
3. **One word for state,** decided by the Worker: `draft`, `submitted`, `published`, `changed` (published, with a newer draft) or `archived`. A page never compares revisions to find it.
4. **Publishing is one thing.** `PUT …/publication` makes the draft at `revision` what learners see, and `DELETE …/publication` withdraws it, for every kind of content. A learning takes a list, so its details, modules, lectures and guide go live together or not at all.
5. **One shape for lists:** `{ items, nextCursor }`.
6. **A save answers the record as the page shows it.** A save that comes too late answers `409` with `current`, the record as it is now, so the page can show what changed and keep what the person typed.
7. **A refusal says what to fix.** `409 not_ready` lists each `problem` with the item, page or step it is about, so the page links to it. "Conflict" is only ever about someone else's change.
8. **Authored records say who changed them last** (`changed`: when, who, and the agent if one acted). It is read from the audit log, which already records it, so nothing is stored twice.
9. **Names, not only ids.** An answer names what it refers to when the person may see it.
10. **The same calls serve agents.** MCP tools are these calls under an agent's roles, not a second API.

```ts
export type ContentState = 'draft' | 'submitted' | 'published' | 'changed' | 'archived'
/** Who last changed a record, from the audit log; `agent` when one acted for them. */
export interface LastChange { at: number; by: { id: string; name: string } | null; agent: string | null }
export interface Page<T> { items: T[]; nextCursor: string | null }

/** What every authored record of a list or page carries. */
export interface Authored { id: string; title: string; state: ContentState; revision: number; changed: LastChange | null; can: Permission[] }

/** `PUT …/learnings/:id/publication`: what goes live together. */
export interface LearningPublication { items: { kind: 'learning' | 'module' | 'lecture' | 'guide'; id: string; revision: number }[] }
/** Why something cannot go live, and where to fix it. */
export interface Problem { code: ProblemCode; item: { kind: ResourceKind; id: string; title: string }; page?: string; step?: string }
```

## What the API built so far gets wrong

The Worker calls built in phase 1 follow the old pages. Checked against the pages above on 24 December 2026:

| Built | Problem | Becomes |
| --- | --- | --- |
| `PUT /quotas/members/:id` and `/groups/:id` | Saves over what staff read, but nothing reads it | A person's and a group's read hold quotas and use |
| `POST /platform/organizations` | An operator cannot list or find organizations | `GET /platform/organizations`, and one of them with its owners |
| `PATCH` with an action, or `POST …/publish`, by kind | Four ways to publish | `PUT` and `DELETE …/publication` |
| `{ collections }`, `{ practiceSets }`, `{ exams }`, `{ materials }`, `{ members }`, … | Every list has its own shape | `{ items, nextCursor }` |
| `management_conflict` | Says nothing about what changed. It also answers an exam whose set is not released | `409` with `current`, or `not_ready` with problems |
| `GET /access/:resource` | Does not say which roles one may give there, so the page offers ones that are refused | Adds the roles that may be given |
| `GET /members`, `/groups` | No `can`, so the page guesses whom one may suspend or add to | Adds `can` |
| Content rows | Neither state nor last change | `Authored` |
| `GET /collections/:id` | No counts, learners or waiting reviews | Adds them |
| Learnings (not moved yet) | Publishing one lecture for the first time takes three calls: the learning, its module, the lecture | One publication |
| Learnings (not moved yet) | Republishing a material blocks every later save of a lecture that cites it | A save checks only sources it adds. A source that went out of date is a check, not a refusal |

`changed` needs one more index on the audit log, by target.

## On every page

- **States are designed, not left over:** loading, empty with its first action, refused, and changed by someone else meanwhile.
- **Phones first.** Areas and the organization fit in the header, lists become rows with their state below, and a table scrolls in its own box only when its columns cannot stack.
- **Agents are visible.** Work an agent did carries its name and whom it acted for, in the same colour everywhere.
- **Wording says what will happen:** "Publish 1 lecture", "Give Author", "Send back with the note".
