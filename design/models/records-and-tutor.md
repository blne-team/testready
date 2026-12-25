# Records and the tutor

**Status: being built in phase 1.** [Attempts](../../workers/src/practice/repository.ts), progress, feedback and [conversations](../../workers/src/assistant/conversations/conversations.ts) are built and tested. A run is [part of its request](#today) until boards, and what follows under [A run](#a-run) is the plan for them. Part of the [models](README.md). Design: [Access](../platform/access.md), [Board rooms and tutor runs](../platform/board-rooms.md#tutor-runs).

## Tables

```mermaid
erDiagram
  memberships ||--o{ attempts : takes
  attempts ||--o{ attempt_items : asks
  attempt_items ||--o{ attempt_answers : answered
  memberships ||--o{ lecture_progress : keeps
  memberships ||--o{ lecture_feedback : sends
  memberships ||--o{ conversations : has
  conversations ||--o{ conversation_turns : has
  memberships ||--o{ assistant_runs : "traced in"
```

These records are not resources. They carry `member_id`, every statement matches it to the session's member, and no role reaches them.

**An attempt says what kind it is:** practising a set, a lecture's checkpoint, the mistakes of a learning, an exam, or a lesson as it is studied. Each kind has its own columns, which the table checks, and one entry in [`attemptRules`](../../workers/src/catalog/questions/attempts.ts) for when verdicts show, whether an answer stands, and what a review goes over. A new kind is a new entry there and a class in [origins.ts](../../workers/src/practice/origins.ts), and nothing else branches.

**A conversation is not of a kind or a place.** It is with [the assistant](../platform/assistant.md), and goes on from page to page. Each turn says where it was asked (`place`), the words it was about (`about`), and what the reply rests on (`sources`), all of which the member must still be able to open to be shown the reply. A turn may name the picture shown with it (`picture_id`), a stored file of the member's that is deleted with the conversation.

**Turns will not hold drawings** (plan). A turn that suggested something on a board says so. The suggestions stay in the board's room, under the turn's id. Deleting the conversation lists them for removal.

## Types

```ts
import type { MaterialReference, TutorKind, TutorPlace, TutorQuestion, TutorReply, TutorStreamEvent } from '@testready/shared'

/** What a run is started with. It is stored in the run before anything else happens. */
export interface RunRequest {
  id: string; organization: string; session: string
  kind: TutorKind; place: TutorPlace; conversationId: string; submissionId: string
  /** The whole question as the browser sends it today: its words, image, document page and the board as measured. */
  question: TutorQuestion; locale: string
  /** For a question about a board: its room, which a lecture may not have yet, the last change seen, and a task it answers. */
  board?: { id: string | null; seq: number; task?: string }
}

export type RunState = 'starting' | 'running' | 'finished' | 'stopped' | 'failed'
/** One finished round of the model, kept so a restarted run continues after it. */
export interface RunStep { index: number; messages: unknown[]; tokens: { input: number; output: number }; at: number }
/** What the browser receives, numbered so it can continue after a break. */
export type RunEvent = { id: number } & (
  | { type: 'text'; event: TutorStreamEvent } | { type: 'doing'; what: string }
  | { type: 'suggested'; suggestion: string } | { type: 'reply'; reply: TutorReply } | { type: 'error'; code: string })

/** What an answered turn rests on. It is shown only while its member can still read all of it. */
export interface TurnBasis { evidence: MaterialReference[]; catalog: { query: string; references: unknown[] }[]; lecture: { id: string; revision: number } | null; guideRevision: number | null }
```

## Today

A run is the request that asks, answered as Server-Sent Events. Its row in `assistant_runs` has the id of the turn it answers, so a repeated request finds the answer it had.

- **When the page goes away** the run goes on, so the answer is there on return, unless the person had stopped it.
- **Each time it asks the model or uses a tool,** it checks that nobody stopped it and that no timed exam has begun.
- **The trace** has the model, rounds, tools and times. What was said is kept beside it (`content`) only while the member lets the organization look at copies.

## A run

```mermaid
stateDiagram-v2
  [*] --> starting : request stored, alarm set
  starting --> running : access and allowance hold
  starting --> failed : refused
  running --> running : step saved
  running --> finished : turn recorded
  running --> stopped : learner stops, access ends or an exam starts
  running --> failed : provider error
  finished --> [*] : deleted after a day
  stopped --> [*]
  failed --> [*]
```

```mermaid
classDiagram
  class TutorRun {
    <<Durable Object>>
    +start(request)
    +steer(message)
    +stop()
    +events(after) stream
    +alarm()
    -loop: Agent
    -saveStep(step)
    -record()
  }
  class TutorKindRules {
    <<interface>>
    +place(request)
    +reach(member) SQL
    +readable(member) SQL
    +prepare(request) RunInput
  }
  class ConversationRepository {
    +list(kind, place, cursor)
    +open(id, cursor)
    +ask(request) RunId
    +remove(id)
    +report(turn)
    +recordTurn(run, turn)
  }
  class Attempts {
    +list(cursor)
    +load(id)
    +state(id, mutation)
    +commit(id, revision, mutation, change)
    +review(id, cursor)
  }
  class Origin {
    <<abstract>>
    +begin(id, digest)
    +refusal()
  }
  Origin <|-- SetOrigin
  Origin <|-- CheckpointOrigin
  Origin <|-- MistakesOrigin
  Origin <|-- ExamOrigin
  Origin ..> Attempts : starts
  class LearnerModel {
    +resolve() profile and allowance
    +charge(tokens)
  }
  ConversationRepository ..> TutorRun : starts
  TutorRun ..> TutorKindRules : prepares with
  TutorRun ..> LearnerModel : before each request
  TutorRun ..> ConversationRepository : records through
  TutorRun ..> AccessModule : access and exams
```

```ts
export interface TutorRunApi {
  start(request: RunRequest): Promise<void>
  steer(message: { id: string; text: string }): Promise<'taken' | 'closed'>
  stop(): Promise<void>
  events(after: number): Promise<ReadableStream<Uint8Array>>
}
```

Storage inside a run: `request`, `steps`, `events` and `steers`. It holds a learner's question and the reply, so it is deleted a day after the run ends whatever the learner's saving preference. What stays is the turn and the trace in D1, by today's rules.

## Rules, and where each is kept

| Rule | Kept by |
| --- | --- |
| A record belongs to one member | `member_id` in its key, matched to the session |
| One run at a time in a conversation, and one answer to a request | The key and a unique index of `assistant_runs`. `begin` inserts the row before the run starts |
| A page that is reloaded finds its run | `assistant_runs` names the conversation of the unfinished run, and the conversation's object has its events |
| A run that died does not block its conversation | Its object closes it within half a minute, or when it is next asked. `begin` closes runs older than a run may last |
| Nothing answers while a timed exam runs | `examRunning()` in the access module, one indexed lookup, before a run starts and before each model request |
| A repeated step changes nothing twice | Batch ids made from the run and the tool call |
| A turn is shown only while its basis can be read | `sources`, matched against the access rule as the conversation is read |
