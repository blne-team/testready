# Boards

**Status: design, not built.** Built in phases 3 and 4. Part of the [models](README.md). Design: [Board rooms](../platform/board-rooms.md), [Learning with agents](../platform/learning-with-agents.md).

## Where things are kept

| In D1 | In the room |
| --- | --- |
| `boards`: owner, learning, lecture, title, goal, size and last sequence number | Items, operations, suggestions and each agent's mode |
| `board_images`: each image, and whether the room still uses it | |
| `room_cleanup`: rooms and conversations still to be removed | |

### Tables in a room

```sql
CREATE TABLE items (
  id TEXT PRIMARY KEY, item TEXT NOT NULL, version INTEGER NOT NULL,
  made_by TEXT NOT NULL, changed_by TEXT NOT NULL, run_id TEXT, evidence TEXT, removed_seq INTEGER
) STRICT;
CREATE TABLE operations (
  seq INTEGER PRIMARY KEY, batch_id TEXT NOT NULL UNIQUE, author TEXT NOT NULL, accepted_by TEXT, run_id TEXT,
  suggestion_id TEXT, forward TEXT NOT NULL, inverse TEXT NOT NULL, at INTEGER NOT NULL
) STRICT;
CREATE TABLE suggestions (
  id TEXT PRIMARY KEY, title TEXT NOT NULL, author TEXT NOT NULL, run_id TEXT, turn_id TEXT, conversation_id TEXT,
  operations TEXT NOT NULL, based_on TEXT NOT NULL, evidence TEXT NOT NULL, state TEXT NOT NULL, at INTEGER NOT NULL
) STRICT;
CREATE INDEX suggestions_conversation ON suggestions(conversation_id);
CREATE TABLE modes (agent TEXT PRIMARY KEY, mode TEXT NOT NULL) STRICT;
```

`author`, `made_by` and `changed_by` are a member's id, an agent's id or `tutor`. An agent may change an item directly only when it made the item and also changed it last.

## Types

```ts
import type { BoardItem, MaterialReference } from '@testready/shared'

export type Actor = { kind: 'member'; id: string } | { kind: 'tutor' | 'agent'; id: string; for: string; run?: string }
export type AgentMode = 'suggest' | 'work_with_me'

export type Operation =
  | { op: 'put'; item: BoardItem }
  | { op: 'patch'; id: string; fields: Record<string, unknown> }
  | { op: 'remove'; id: string }
/** Changes applied together or not at all. `seen` is the version of each changed item its sender last had. */
export interface Batch { id: string; operations: Operation[]; seen: Record<string, number> }
export interface AppliedBatch { seq: number; batch: Batch; author: Actor; acceptedBy?: string; at: number }

export type SuggestionState = 'open' | 'accepted' | 'rejected' | 'outdated' | 'undone'
export interface Suggestion {
  id: string; title: string; author: Actor; turnId: string | null
  operations: Operation[]; basedOn: Record<string, number>; evidence: MaterialReference[]; state: SuggestionState
}

/** A task, a new kind of board object. */
export interface TaskObject {
  kind: 'task'; id: string; box: { x: number; y: number; width: number; height: number }
  purpose: 'check' | 'retry' | 'explain' | 'free'; title: string
  assignee: 'learner' | 'tutor' | { agent: string }; about: string[]
  state: 'open' | 'working' | 'submitted' | 'done' | 'dismissed'
  /** The missed question a `retry` task is about. */
  question?: { set: string; question: string } | { lecture: string; question: string }
}

export type FromBrowser =
  | { type: 'change'; batch: Batch } | { type: 'undo'; run?: string }
  | { type: 'answer'; suggestion: string; accept: boolean } | { type: 'mode'; agent: string; mode: AgentMode }
  | { type: 'presence'; at?: { x: number; y: number }; selection?: string[] }
export type ToBrowser =
  | { type: 'board'; seq: number; items: BoardItem[]; suggestions: Suggestion[]; more: string | null }
  | { type: 'changed'; change: AppliedBatch } | { type: 'refused'; batch: string; reason: BatchRefusal }
  | { type: 'suggestion'; suggestion: Suggestion } | { type: 'presence'; who: Actor; doing?: string; at?: { x: number; y: number } }
  | { type: 'closed'; reason: 'access' | 'deleted' }
export type BatchRefusal = 'not_allowed' | 'invalid_item' | 'item_changed' | 'item_gone' | 'text_storage_limit' | 'paused_for_exam'
```

## Classes

```mermaid
classDiagram
  class BoardRoom {
    <<Durable Object>>
    +connect(participant) WebSocket
    +apply(actor, batch)
    +suggest(actor, suggestion)
    +answer(member, suggestion, accept)
    +changes(actor, after)
    +page(actor, cursor)
    +forget(conversation)
    +clear()
  }
  class ItemStore {
    +read(id)
    +apply(batch) AppliedBatch
    +undo(selector)
    +trim()
  }
  class BoardRules {
    <<pure>>
    +mayApplyDirectly(actor, item, mode)
    +merge(item, patch)
    +inverse(batch)
    +nextTaskState(task, event)
  }
  class RoomAccess {
    +decision(member) cached 60 s
    +readableSources(member)
  }
  class BoardIndex {
    +create(learning, lecture)
    +list(learning)
    +open(board)
    +reported(board, seq, bytes)
    +imagesInUse(board, images)
  }
  BoardRoom *-- ItemStore
  BoardRoom *-- RoomAccess
  BoardRoom ..> BoardRules
  BoardRoom ..> BoardIndex : reports to
```

In the browser, `useBoardRoom` replaces `useLearnerBoard`. It holds the items as the room last confirmed them and the learner's unconfirmed batches on top. `BoardRules` is in `shared`, so both sides merge the same way.

```ts
export interface BoardRoomApi {
  apply(actor: Actor, session: string, batch: Batch): Promise<AppliedBatch | { refused: BatchRefusal }>
  suggest(actor: Actor, session: string, suggestion: Omit<Suggestion, 'state'>): Promise<{ id: string } | { refused: BatchRefusal }>
  changes(actor: Actor, session: string, after: number): Promise<{ seq: number; changes: AppliedBatch[] } | 'too_old'>
  forget(conversationId: string): Promise<void>
}
```

## Rules, and where each is kept

| Rule | Kept by |
| --- | --- |
| Every item is valid | `boardObject('board')`, on each resulting item |
| A batch applies once, completely or not at all | `batch_id` is unique, and one transaction |
| An agent never overwrites what it has not seen | `seen`, compared for agents only |
| An agent changes a person's item only by suggestion | `mayApplyDirectly` |
| Hidden items stay hidden | `RoomAccess.readableSources`, for each connection |
| An image in use is never swept | `imagesInUse` is written before the change is accepted, and cleared after the image is gone |
| A deleted board or conversation leaves nothing behind | Triggers fill `room_cleanup`. The daily job empties it |
