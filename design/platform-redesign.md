# Platform redesign: organizations, one access layer, live boards

**Status: direction agreed, 23 December 2026. Nothing here is built. Phase 0, the test on Cloudflare, is done.** The existing documents in this folder describe today's system and stay correct until a phase lands. That phase then rewrites them.

TestReady becomes a platform that hosts many organizations, each with its own people, groups, content and AI setup. Two parts are replaced:

1. **Access.** Every grant becomes one kind of record: *this principal has this role at this scope*. One module answers every access question.
2. **The board.** A board becomes a live document that people and agents change through the same operations, under the same access rules. Every change is attributed and can be undone.

The rest stays: Vue, Hono, D1, R2, the Konva board, the board object model, the lesson format, the item and attempt model, the pi agent loop, passkeys and MCP sign-in.

## The documents

| Document | Read it for |
| --- | --- |
| This overview | The whole system on one page, the decisions and the build order |
| [Organizations](platform/organizations.md) | Tenants, membership, joining, recovery, settings and isolation |
| [Access](platform/access.md) | Roles, scopes, conditions, the SQL rule and delegation |
| [Pages](platform/pages.md) | What each page is for, and so what the API answers |
| [Agents that prepare and manage](platform/agents.md) | What agents that people connect may do, and their tools |
| [One assistant on every page](platform/assistant.md) | Our own agent, on every page, for whatever the person could do there themself |
| [Learning with agents](platform/learning-with-agents.md) | What learners and the tutor do together on a board, with screens |
| [Board rooms and tutor runs](platform/board-rooms.md) | How live boards and agent runs work underneath |
| [Data model](platform/data-model.md) | How each current table changes, and how a new deployment starts |
| [Models](models/README.md) | Every table, type and class, and how the code is organized |

## Why change

**Access is granted in eight ways.** They are `users.role`, `account_permissions`, `learner_groups.permissions`, `management_grants`, `collection_management_grants`, a collection's audience, its free preview, and `sessions.agent_access`. Ownership of private records adds a ninth rule. [policy.ts](../workers/src/platform/policy.ts) checks part of this in TypeScript and [access-sql.ts](../workers/src/platform/access-sql.ts) checks it again in SQL, through about 200 predicate calls in 33 Worker files. As a result:

- Learner features apply to the whole site. Staff cannot give a group the tutor in one collection and withhold it in another that the group also reads.
- Roles are fixed in code. An organization cannot define its own.
- There is no tenant. Settings are single rows, and group names and practice set slugs are unique across the site.

**The tutor and the learner take turns on the board.**

- The tutor works on a copy of part of the board and shows one proposal at the end of its turn. The learner keeps or discards all of it.
- The learner can draw meanwhile, but the tutor does not see it until the next question. Keeping fails if an item the proposal edits has changed, or if the board was changed elsewhere.
- Agents connected through MCP can write lessons but cannot see or change a board.
- A run streams from the Worker request that started it. Cloudflare allows background work [up to 30 seconds after the client disconnects](https://developers.cloudflare.com/workers/platform/limits/), so a longer run can be cut off when the learner closes the tab.

## The system

```mermaid
flowchart TB
  subgraph people[People and agents]
    B[Browser: Vue app]
    M[Connected agent over MCP]
  end
  subgraph edge[Public]
    S[Site Worker<br/>assets, sign-in rate limits]
  end
  subgraph private[Private application Worker]
    R[Routes]
    A{{Access module}}
    R --> A
    BR[(Board room<br/>one Durable Object per board)]
    TR[(Tutor run<br/>one Durable Object per run)]
  end
  D[(D1<br/>organizations, access,<br/>content, records)]
  F[(R2<br/>files by organization)]
  P[AI providers<br/>each organization's keys]
  B -->|HTTPS and WebSocket| S
  M -->|OAuth and MCP| S
  S --> R
  R --> BR
  R --> TR
  TR -->|operations| BR
  TR --> P
  A --> D
  BR -->|rechecks access| A
  TR -->|rechecks access| A
  R --> F
```

**One request, start to finish:**

1. The site Worker passes the request to the private application Worker.
2. The Worker finds the account from the session and the organization from the address.
3. The access module decides with one SQL rule. Lists are filtered and writes are guarded by that same rule.
4. Board changes go to the board's room. Tutor questions start a run, and the run changes the board through the room like everyone else.

## The main ideas

```mermaid
flowchart LR
  Acc[Account<br/>one person's sign-in] --> Mem[Membership<br/>the person in one organization]
  Mem --> Org[Organization]
  Mem --> G[Group]
  Mem & G --> As[Role assignment]
  Ro[Role<br/>a set of permissions] --> As
  As --> Sc[Scope<br/>organization, group, collection,<br/>learning, module, practice set, board…]
  Sc --> Ro2[What they may do there,<br/>and everywhere beneath it]
```

- **An organization is a tenant.** An account can belong to several. Its membership, not the account, holds its roles, groups and records.
- **A role applies where it is assigned,** and to everything beneath that point. Grants only add, so access is always explained by listing assignments.
- **Learners' work is private by structure.** Boards and own learnings live in a personal space outside the organization's scope. Attempts and conversations belong to the member. No staff role reaches either, except a tutor turn the learner chooses to report, as today.
- **A board has one write path.** The browser and the tutor send the same operations.
- **The learner stays in charge.** Agents suggest by default, never directly change what a learner made, and hand the work back.

## Decisions

| # | Decision | Reason |
| --- | --- | --- |
| 1 | Only platform operators create organizations | Self-service sign-up needs abuse handling, verification and probably billing |
| 2 | Boards are built so several people can share one, but sharing ships last and starts switched off | Learner-and-agent work is the core. This replaces the earlier decision against live shared editing |
| 3 | Each organization adds its own AI keys. The platform may offer a default with an allowance | Costs stay with whoever causes them |
| 4 | One shared D1 database with `organization_id` in every tenant table | See [Organizations](platform/organizations.md#isolation) |
| 5 | RBAC grants plus a fixed list of attribute conditions, written as one SQL rule | See [Access](platform/access.md#why-not-an-authorization-product) |
| 6 | An ordered operation log on the server, not a CRDT | See [Board rooms](platform/board-rooms.md#why-an-ordered-log) |
| 7 | One tutor with skills, not a team of agents | See [Learning with agents](platform/learning-with-agents.md#one-tutor-several-skills) |
| 8 | Nothing existing is carried over: no data migration and no compatibility layers | The owner's choice. It leaves the design free. See [Data model](platform/data-model.md#starting-fresh) |
| 9 | Tutors and connected agents pause while a learner has a timed exam running | It closes an easy way to get help. See [Access](platform/access.md#conditions) |
| 10 | Better lesson timing comes before the platform phases | It is independent of them and improves lessons soonest. See [Lesson presentation](lesson-presentation.md) |

Decisions 1 to 3 and 8 to 10 are the owner's, made on 23 December 2026. The rest are design choices the owner can still change.

## Build order

Each phase ships on its own and leaves one implementation of whatever it touches.

```mermaid
flowchart LR
  L[Lesson presentation<br/>timing first] --> P1
  P0[0. Prove the board<br/>on the real plan] --> P3
  P1[1. Organizations<br/>and access] --> P2[2. Running many<br/>organizations]
  P1 --> P3[3. Board rooms]
  P3 --> P4[4. Working together]
  P4 --> P5[5. Shared boards]
```

| Phase | Delivers | Done when |
| --- | --- | --- |
| **First: lesson timing** | [Phrase timing](lesson-timing.md). The other steps of [Lesson presentation](lesson-presentation.md#order-of-work) and [Preparing lectures with an agent](authoring-with-agents.md) can follow at any time | Reveals land on their words after a change of voice |
| **0. Prove the board** (done, 24 December 2026: [results](platform/board-rooms.md#what-phase-0-showed)) | A throwaway room and tutor run on the real Cloudflare plan | Two tabs and an agent edit one board, and CPU, duration and reconnection are measured |
| **1. Organizations and access** | The new schema, the access module, every query moved to it, the access pages for giving roles, and a first organization made by an operator | The cross-organization test passes on every route, and each arrangement in [the access table](platform/access.md#how-todays-arrangements-look) can be set up and works |
| **2. Running many organizations** | Creating, switching and configuring organizations, custom roles and the operator area | Two organizations with overlapping members cannot see each other |
| **3. Board rooms** | Live boards with attribution and undo, and tutor runs that survive a closed tab. The tutor suggests through operations | The old save, merge, proposal and steering code is deleted |
| **4. Working together** | Tasks, *Work with me*, and the three workflows | A learner and an agent complete each workflow on desktop and phone |
| **5. Shared boards** | Several people on one board, switched on per organization | Each person's access is respected on a shared board |

Organizations and access go together because both change every query. Phase 0 confirmed the board design on the Free plan.

**Not included:** billing, a custom domain per organization, staff views of learner results, and the split into libraries and courses planned in [Learning §9](learning.md#9-courses-libraries-and-access). This redesign keeps today's collections and learnings. The access model can take the split later, because a library and a course would each be a scope.

## Risks

| Risk | What we do |
| --- | --- |
| Cloudflare's pages disagree on the CPU a Durable Object may use on the Free plan | [Measured](platform/board-rooms.md#what-phase-0-showed): about 30 seconds. Cloudflare could change it, so rooms and runs stay far below it |
| All organizations share one plan's daily limits | Cap each organization, and move to Workers Paid before a second real organization joins |
| Phase 1 touches every query | The access module replaces the predicates one area at a time on a branch, with the cross-organization test covering all routes before release |
| A room may act on access that ended up to 60 seconds ago | Accepted for boards only. [Details](platform/board-rooms.md#access-inside-a-room) |
| AI help can reduce learning | Hand-back is part of the design. [Evidence](platform/learning-with-agents.md#what-the-evidence-says) |
