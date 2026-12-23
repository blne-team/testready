# Board rooms and tutor runs

**Status: agreed direction, not built.** Part of the [platform redesign](../platform-redesign.md). [Learning with agents](learning-with-agents.md) says what this must support. Phase 0 tests the parts marked *to measure*.

Every board gets a **room**, a Cloudflare Durable Object that holds the board and puts everyone's changes in order. Every tutor turn gets a **run**, a second Durable Object that outlives the browser tab.

## Parts

```mermaid
flowchart LR
  subgraph browser[Browser]
    K[Konva board] <--> RC[Room connection<br/>local changes, retries]
    TV[Tutor view]
  end
  subgraph worker[Application Worker]
    RT[Routes and access module]
    MCP[MCP server]
  end
  RC <-->|WebSocket| RM[(Board room<br/>items, operations,<br/>suggestions)]
  RT -->|opens| RM
  TV <-->|events| RT
  RT <--> RUN[(Tutor run<br/>steps, events, messages)]
  RUN -->|operations| RM
  MCP -->|operations| RM
  RM -->|title, size, last change| D[(D1)]
  RUN -->|turn, usage, trace| D
```

| Kept in | What |
| --- | --- |
| **Room** | Items, operations, suggestions, tasks (which are items) and each agent's mode |
| **D1** | The board's title, goal, owner, learning, size and last change. Conversations, turns, traces and usage |
| **R2** | Images, as today. D1 keeps which board uses each one |

## Operations

There are three, and everyone uses them:

| Operation | Effect |
| --- | --- |
| `put` | Adds a whole item, or restores a removed one |
| `patch` | Changes named fields of an item |
| `remove` | Removes an item |

Items are still drawn in the order of their UUIDv7 ids, so no ordering operation is needed. Every resulting item must pass the shared `boardObject` schema, as board saves do today. Tasks are a new kind in that schema.

Operations travel in a **batch**: an id made by the sender, the operations, and for each changed item the version the sender last saw. The room applies a batch completely or not at all.

### Making a change

```mermaid
sequenceDiagram
  participant A as Learner's tab
  participant R as Room
  participant O as Other tab or run
  A->>A: Shows the change at once
  A->>R: Batch b1
  R->>R: Access, schema, size
  R->>R: One transaction: items and the operation log, seq 42
  R-->>A: b1 accepted as 42
  R-->>O: Batch 42
```

- The browser sends a batch when an action ends: a stroke is finished, a drag is dropped, typing pauses. Movement in between is presence, not a change.
- Sending the same batch id twice has no second effect, so retries are safe.
- If the room refuses a batch, the browser puts the items back and says why.

### Two changes to one thing

| Case | Result |
| --- | --- |
| Different items, or different fields of one item | Both apply |
| The same field, from two people | The one the room receives last stays |
| An item one side removed | A patch to it is refused. The sender sees it gone, and undo brings it back |
| An agent patches or removes an item that changed since it read it | Refused, with the current item. The agent reads again |
| A position and size | One field. They change together |

An agent therefore never overwrites something it has not seen. Two people may, but only in the same field at the same moment, and undo recovers it.

### Undo

Each batch stores what is needed to reverse it. Undo is a new batch, not a change to history:

- **A person's undo** reverses their own latest batch, or the latest suggestion they accepted, and leaves others' work alone.
- **Undoing a run** reverses all batches of that run, newest first.
- **An item someone else has changed since** is skipped, and the learner is told.

### Why an ordered log

| | Ordered log on the server (chosen) | CRDT such as Yjs |
| --- | --- | --- |
| Merging | Per item and field, enough for shapes and short notes | Also merges long text typed at once |
| Hidden items | The room sends each person only what they may see | Every participant holds the whole document |
| Checking a write | Before it is applied | After it has been merged |
| Working offline for long | Weak: later changes may be refused | Strong |

TestReady must hide tutor items whose sources a person can no longer read, and must check each write. Figma chose a central server with last-writer-wins per property for [similar reasons](https://www.figma.com/blog/how-figmas-multiplayer-technology-works/). The cost is that two people typing in the same note at once do not merge.

## Connecting

```mermaid
sequenceDiagram
  participant B as Browser
  participant W as Worker
  participant A as Access module
  participant R as Room
  B->>W: GET …/boards/:id/room (WebSocket upgrade, last seq 40)
  W->>W: Check Origin and session
  W->>A: board.view here? And board.edit?
  A-->>W: Allowed
  W->>R: Hand over the connection with member,<br/>rights (view or edit) and expiry
  R-->>B: Changes 41 and 42, or the whole board if 40 is too old
  loop While open
    B->>R: Batches
    R-->>B: Batches and presence
  end
```

- **Sign-in** uses the existing session cookie. The Worker checks the `Origin` header itself, because browsers do not apply CORS to WebSockets. Tokens never appear in the address.
- **The site Worker** must return the upgrade response untouched. Today it rebuilds each response to add a header, which must not happen to a WebSocket. *To measure.*
- **After a dropped connection** the browser waits a little longer each time, reconnects with its last sequence number and sends unconfirmed batches again. If access has ended, it closes the board and says so.
- **A large board** arrives in pages, as today.

```mermaid
stateDiagram-v2
  [*] --> Connecting
  Connecting --> Live : changes received
  Live --> Reconnecting : connection lost
  Reconnecting --> Live : caught up, unconfirmed batches sent
  Reconnecting --> ReadOnly : offline too long
  ReadOnly --> Live : reconnected
  Live --> Closed : access ended or board deleted
  Reconnecting --> Closed : access ended or board deleted
```

Unconfirmed changes live only in memory, in keeping with the rule that learner data is not stored in the browser. *Read only* starts after two minutes offline, so a learner cannot build up a long stretch of work that a closed tab would lose. Leaving with unconfirmed changes asks first, as today.

## Access inside a room

A room cannot ask D1 before every message without losing speed, so it keeps each decision for a short time.

| Event | What is checked |
| --- | --- |
| Connecting | Everything, in D1 |
| Any use after 60 seconds | Everything again, before the next message is accepted or sent to that person |
| A tutor run | The person's permission before each model request, as today. The room also checks each batch |
| An access change made in TestReady | Nothing is pushed to rooms. The 60 seconds are the limit |

So someone who loses access can use an open board for at most 60 seconds more. Every other page keeps checking each request.

**Hidden items.** For each person the room asks the access module which sources they may read, and keeps the answer with the decision. It leaves out items and suggestions that rest on anything else. A removed or changed hidden item is reported only as "something you cannot see changed" when a change of theirs fails because of it.

## Suggestions

A suggestion is a stored batch that has not been applied. It holds a title, its operations, the versions it was based on, its run, its author and its sources.

- **Accepting** applies its operations in one transaction, with the agent as author and the learner as the one who accepted. If an item it changes has a new version, the suggestion becomes *outdated* and nothing is applied.
- **Checks before showing it** are the same as for a change: schema, size, layout collisions and sources.
- **Replay.** The original drawing stays with the suggestion after it is accepted, so a conversation can replay what was taught, as [today](../board-conversation.md).
- **Deleting a conversation** removes its suggestions and drawings from the room. Items the learner accepted stay on the board, as today.
- **A taught page** stays one item in one set and keeps its reserved free space.

## Tutor runs

A run executes the existing pi agent loop inside its own Durable Object.

```mermaid
sequenceDiagram
  actor L as Learner
  participant W as Worker
  participant U as Run
  participant P as AI provider
  participant R as Room
  participant D as D1
  L->>W: Question, or a task for the tutor
  W->>W: Access, allowance, conversation place
  W->>U: Start with the question and board position
  W-->>L: Run id, then its events
  loop Until finished or stopped
    U->>U: Access, allowance and messages from the learner
    U->>P: Model request
    P-->>U: Text and tool calls
    U->>R: Operations or suggestions
    U->>U: Save the step
    U-->>L: Text as it arrives
  end
  U->>D: Turn, usage and trace in one batch
  U-->>L: Finished
```

**Why not inside the request, or the room?**

- A Worker request may continue only [30 seconds after the learner disconnects](https://developers.cloudflare.com/workers/platform/limits/).
- A room waiting for a model could not hibernate, so it would be billed for the whole wait.

**Details:**

- **Driven by an alarm.** Starting a run stores its input and sets an alarm. The alarm does the work, for up to [15 minutes](https://developers.cloudflare.com/workers/platform/limits/). Today's limit of 10 minutes for a run fits.
- **Restarts.** A deployment or fault can restart the object at any time. The run saves each finished step and continues from the last one. A model request that was under way is made again, which costs its tokens again.
- **No double changes.** A batch id comes from the run and the tool call, so a repeated step changes nothing twice.
- **Steering and stopping** are calls to the run. They replace the `active_tutor_runs` and `tutor_steers` tables and their polling.
- **Events** reach the browser through the Worker as Server-Sent Events, for every kind of conversation. A browser that reconnects names the last event it received.
- **One run per conversation at a time.** A run is deleted a day after it ends. The turn and trace in D1 follow today's retention and saving preferences.

### What the tutor reads

Today the tutor reads a slice of the board: the selection first, then what is near the view, within the site's limit. That stays for the first look. During a run it then reads only what changed since, by sequence number.

| Tool today | Becomes |
| --- | --- |
| `read_board` | `read_board`, then `read_changes` within the run |
| `add_items`, `update_items`, `connect`, `arrange`, `remove_items` | The same tools, producing operations |
| `teach_page` | Unchanged for the model. Produces one set with one page |
| — | `group_changes` names a set |
| — | `create_task`, `update_task` |

Placement stays the application's job. The browser still supplies measured boxes of lesson objects, because only it lays pages out.

## Storage in a room

[Boards](../models/boards.md) has the tables, types and classes. In outline, a room holds items with a version and their author, an ordered list of operations, suggestions with what they were based on, and each agent's mode.

- **History** is trimmed to the latest 2,000 batches or 30 days, whichever keeps less. Undo and catching up reach that far back. Older reconnections load the whole board. Removed items go at the same time.
- **Size.** Items still count toward the learner's text quota. The room reports its size to D1 when it settles, and learns how much room is left with each access decision. Two boards edited at once could pass the quota by up to 60 seconds of drawing.
- **Images.** Before the room accepts a change or a suggestion that shows an image, it records in D1 that this board uses it. It clears that record only after the image has left the items, the suggestions and the history. If either step fails, the image is kept too long, never deleted too early. The daily sweep, the file quota and image serving read this record in place of today's queries over board items and proposals.
- **Recovery.** A room can be restored to any point in the [past 30 days](https://developers.cloudflare.com/durable-objects/api/sqlite-storage-api/), on its own.
- **Export** reads each room in turn, a page at a time.
- **Deletion.** A D1 trigger lists every deleted board for cleanup, including boards deleted along with a learning or a membership. The room is then emptied, and the daily job retries until it succeeds, so no orphan remains.

## Limits and cost

Free plan limits are per day, for the whole deployment ([pricing](https://developers.cloudflare.com/durable-objects/platform/pricing/)):

| Limit | Allows, roughly |
| --- | --- |
| 100,000 requests. 20 incoming WebSocket messages count as one, and outgoing ones are free | Up to 2 million board messages if nothing else used it |
| 100,000 rows written | About 20,000 changes, at 5 rows each: the item, the log and its index, and later the log's removal. Run steps and alarms also count |
| 13,000 GB-seconds | About 1,700 one-minute tutor runs. A room costs nothing while it can hibernate |
| 5 GB stored, 1 GB per object | Far above what boards use today |

**Rows written run out first.** That is why the browser sends finished strokes and drops, never each movement.

Presence is sent at most 10 times a second, only when someone else is on the board, and is never stored.

**Phase 0 must answer:**

1. How much CPU may a Durable Object use per message, and in an alarm, on the Free plan? Cloudflare's pages disagree: [one](https://developers.cloudflare.com/durable-objects/platform/limits/) gives 30 seconds and says Workers limits apply, and [the Workers page](https://developers.cloudflare.com/workers/platform/limits/) gives 10 ms.
2. Does the WebSocket pass through the site Worker and the service binding?
3. How long does a change take to reach a second tab?
4. How much duration does a real tutor run use?
5. What happens to a room and a run during a deployment?

If the Free plan's CPU limit is too low for a run, runs need Workers Paid. Rooms are small enough that we expect them to fit either way, and phase 0 checks that too.

## What goes away

| Today | Replaced by |
| --- | --- |
| Autosave, three-way merge and tab messages in [useLearnerBoard.ts](../../frontend/src/features/learning/board/useLearnerBoard.ts) | The room connection |
| `board_items`, and the board's `revision` and `write_token` | Items and operations in the room |
| `tutor_proposals` and [board-proposals.ts](../../workers/src/learning/board-proposals.ts) | Suggestions |
| [control.ts](../../workers/src/tutor/control.ts), `active_tutor_runs`, `tutor_steers` | Calls to the run |
| The keep and discard dialog for conflicting edits | Order in the room, and undo |
