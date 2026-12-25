# Models

**Status: design, 23 December 2026. Lesson timing is built, and phase 1 has begun.** These documents turn the agreed designs into tables, types and classes. They say *what the parts are*. The design documents say *why*.

| Document | Covers | Built in |
| --- | --- | --- |
| [Lessons](lessons.md) | Moments, narration clips, checks, the storyboard | First, on today's schema |
| [Organizations and access](organizations-and-access.md) | Accounts, memberships, groups, roles, the access rule, agents | Phase 1 |
| [Content](content.md) | Collections, practice, exams, learnings, lectures and their review, materials | Phase 1 |
| [Records and the tutor](records-and-tutor.md) | Attempts, progress, conversations, runs | Phases 1 and 3 |
| [Boards](boards.md) | Rooms, operations, suggestions, tasks | Phases 3 and 4 |
| [Settings and files](settings-and-files.md) | Limits, AI configuration, stored files, audit | Phase 1 |
| [schema.sql](../../workers/schema.sql) | Every D1 table. The branch of phase 1 runs on it. It is as it will stand after phase 3, so `board_items` and `tutor_proposals` are not in it | |

## How the code is organized

```mermaid
flowchart BT
  shared[packages/shared<br/>types, limits, rules]
  platform --> shared
  access --> platform
  ai --> access
  signin[sign-in] --> ai
  catalog --> signin
  teaching --> catalog
  learning --> teaching
  practice --> learning
  management --> practice
  mcp --> management
  assistant --> mcp
```

Two modules are new: `access`, which alone reads the access tables, and `assistant`, which answers people with the tools of `mcp`. A third, `boards`, comes with live boards, between `catalog` and `teaching`. Whether a timed exam is running is a condition of the access rule's module, so nothing need reach up to practice for it. [The source map](../source-map.md#source-layout) has the folders inside each. Each module may use only those beneath it, as today. The browser's features stay separate from each other, as today.

| Kind of class | Role | Example |
| --- | --- | --- |
| **Repository** | Reads and writes one area in D1 for one session. Every statement carries the access rule | `LearningRepository` |
| **Durable Object** | Holds live state and puts changes in order | `BoardRoom`, `TutorRun` |
| **Adapter** | Speaks to one outside service | `fishAudio` |
| **Rules in `shared`** | Pure functions, the same in the Worker, the browser and tests | `lessonMoments` |

Everything else stays a function or a Vue composable. We add no service layer, no dependency injection and no object-relational mapper.

### The base of every repository

```ts
import type { D1Database, D1PreparedStatement } from '@cloudflare/workers-types'

/** Where a request acts: one organization, in one session. Who acts, and through which agent, follows from the session in SQL. */
export interface Scope { db: D1Database; organization: string; session: string }

export abstract class ScopedRepository {
  constructor(protected readonly scope: Scope) {}
  /** ?1 the organization and ?2 the session digest, which every statement begins with. */
  protected get args(): readonly [string, string] { return [this.scope.organization, this.scope.session] }
  protected prepare(sql: string, ...rest: unknown[]): D1PreparedStatement {
    return this.scope.db.prepare(sql).bind(...this.args, ...rest)
  }
}
```

It replaces `AccountRepository`. The difference matters: a repository is never told who the member is. It passes the session, and SQL finds the member and the agent. No caller can name someone else.

```mermaid
classDiagram
  class ScopedRepository {
    <<abstract>>
    #scope: Scope
    #args
    #prepare(sql)
  }
  ScopedRepository <|-- MemberRepository
  ScopedRepository <|-- AccessRepository
  ScopedRepository <|-- ContentRepository
  ScopedRepository <|-- LearningRepository
  ScopedRepository <|-- LectureAuthoring
  ScopedRepository <|-- Materials
  ScopedRepository <|-- Attempts
  ScopedRepository <|-- ConversationRepository
  ScopedRepository <|-- BoardIndex
  ScopedRepository <|-- SettingsRepository
  class BoardRoom {
    <<Durable Object>>
  }
  class TutorRun {
    <<Durable Object>>
  }
  BoardIndex ..> BoardRoom : opens
  ConversationRepository ..> TutorRun : starts
  TutorRun ..> BoardRoom : changes
```

## Deleting

Everything that can be given access is a row of `resources`, and a record goes with that row. Two statements in one batch delete something. The first matters only in a member's own learning, where every lecture is published as it is saved: a lecture drafted in another module but still published in this one is withdrawn, so it stays.

```sql
UPDATE learning_lectures SET publication = NULL, published_revision = NULL, published_module_id = NULL
WHERE organization_id = ?1 AND published_module_id = ?2 AND module_id <> ?2
  AND learning_id IN (SELECT id FROM learnings WHERE organization_id = ?1 AND owner_id IS NOT NULL)
```

The second finds everything that goes together: what lies beneath it, lectures drafted in a deleted module, and boards and own materials about a deleted learning.

```sql
WITH held AS (SELECT resource_id AS id FROM resource_scopes WHERE organization_id = ?1 AND scope_id = ?2),
lectured AS (SELECT id FROM held
  UNION SELECT id FROM learning_lectures WHERE organization_id = ?1 AND module_id IN (SELECT id FROM held)),
gone AS (SELECT id FROM lectured
  UNION SELECT id FROM boards WHERE organization_id = ?1
    AND (learning_id IN (SELECT id FROM lectured) OR lecture_id IN (SELECT id FROM lectured))
  UNION SELECT id FROM materials WHERE organization_id = ?1 AND learning_id IN (SELECT id FROM lectured))
DELETE FROM resources WHERE organization_id = ?1 AND id IN (SELECT id FROM gone)
  -- Nothing learners see goes with it: a staff learning, module or lecture is withdrawn first.
  AND NOT EXISTS (SELECT 1 FROM learnings WHERE organization_id = ?1 AND id = ?2 AND owner_id IS NULL AND published_revision IS NOT NULL)
  AND NOT EXISTS (SELECT 1 FROM learning_modules m JOIN learnings g ON g.organization_id = ?1 AND g.id = m.learning_id AND g.owner_id IS NULL
    WHERE m.organization_id = ?1 AND m.id = ?2 AND m.published_revision IS NOT NULL)
  AND NOT EXISTS (SELECT 1 FROM learning_lectures l JOIN learnings g ON g.organization_id = ?1 AND g.id = l.learning_id AND g.owner_id IS NULL
    WHERE l.organization_id = ?1 AND l.published_revision IS NOT NULL AND ?2 IN (l.id, l.module_id, l.published_module_id))
```

- **A forgotten record stops the deletion.** Foreign keys between records only check. If a new kind of record is added and this statement does not know it, the deletion is refused as a whole.
- **What learners can see stays.** A staff learning, module or lecture is withdrawn before it can be deleted, as today.
- **Collections, practice sets and exams are archived, never deleted,** as today, because attempts refer to them.
- **An agent** takes its session with it. Ending an agent's session, or clearing expired ones, means deleting the agent first. The daily cleanup deletes expired agents, then expired browser sessions.
- **An account** is deleted after its memberships' spaces.
- **An organization** is deleted last, in this order: the members' spaces, answer keys, questions, releases, the other resources, and then the organization with its settings.

**Two limits of D1 shaped this, and its documentation mentions neither.** It allows ten levels of cascading deletes, counted over every path that could happen, so foreign keys cannot cascade everywhere. It also allows only five parts in a combined query. Our tests on the real engine found both. Local SQLite has neither, so test schema changes with Wrangler's engine.

## How this was checked

`schema.sql` was loaded into the D1 engine that Wrangler uses locally, and 56 checks ran against it. They cover the structure, access, publishing, submitting, deleting and closing an organization. Another 14 checks cover the [access rule](organizations-and-access.md#the-access-rule), and 44 the [timing rules](lessons.md#the-rules-as-functions). The TypeScript in these documents compiles against today's shared package.

An independent review then found faults that the first version of these checks had missed, among them an agent's session that outlived its agent. The checks now include every case it found.

The checks are throwaway scripts. Each phase turns the ones it needs into real tests.
