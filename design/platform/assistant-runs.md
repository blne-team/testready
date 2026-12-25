# Answers that outlive the page

**Status: built on 25 December 2026, on the branch.** It took one part of [tutor runs](board-rooms.md#tutor-runs), planned with live boards, and built it for [the assistant](assistant.md). Part of the [platform redesign](../platform-redesign.md).

An answer may take ten minutes (`assistantLimits.runMs`). A Worker request lasts that long only while its page is open: once the page is gone, Cloudflare cancels it after [at most 30 seconds](https://developers.cloudflare.com/workers/runtime-apis/context/), without telling our code. A lecture being drafted then stopped half way, with no turn to show what was changed and no Undo.

## How it works

**Each conversation has a Durable Object, and its answers are made there** ([conversation-run.ts](../../workers/src/assistant/answers/conversation-run.ts)). An object is not cancelled when its caller goes. A conversation has one run at a time, so everything about the run is found by the conversation's id.

```mermaid
sequenceDiagram
  actor P as Page
  participant W as Worker
  participant R as Conversation's object
  participant D as D1
  P->>W: Question
  W->>R: The same request
  R->>D: begin
  R-->>P: Events, through the Worker
  Note over P: The tab closes
  R->>R: Goes on
  P->>W: Opened again: is anything being answered?
  W->>D: The unfinished run
  W-->>P: Its conversation, with the turns before
  P->>R: Follow it, through the Worker
  R-->>P: What was asked and said so far, then the rest
  R->>D: Turn, changes and usage
```

| Part | How |
| --- | --- |
| **Asking** | The Worker admits the request and hands it on as it is. The object answers it with routes of the application's own ([answering.ts](../../workers/src/assistant/answers/answering.ts)), which admit the person again by the same rule. A question sent twice is answered once |
| **Coming back** | The first time someone opens the assistant on a page, it asks once whether anything is being answered (`GET …/assistant/running`). A conversation from the list says so itself (`running`). Following it (`GET …/conversations/:id/run`) begins with all that came before, in as few events as say it |
| **A connection that breaks** | The page follows the run once more, and says what went wrong only when that fails too |
| **Stopping** | Reaches the object at once. D1 still decides before each model request whether a run may go on, since access can end and an exam can begin |
| **Deleting a conversation** | Ends its run |
| **Too long** | An alarm looks after the run every half minute (`runWatchMs`), and stops one that takes longer than it may |
| **A restart of the object** | Ends the run. The alarm, or the next request that comes, finds that it is no longer in memory and closes it in D1: with a turn when it had changed something, or as a failure |

**The person's session is never stored.** The tools act in it, and D1 holds only its digest. The object has the token in memory, from the request, and on disk only what closes a lost run: the question and the session's digest, both deleted as the run ends.

**So a run is not resumed after a restart.** Resuming needs the token on disk, and every tool call made safe to repeat. Restarts are rare: in [phase 0](board-rooms.md#what-phase-0-showed) a deployment let a run finish. Live boards can add saved steps to the same object.

## What was measured

On 25 December 2026, with a throwaway Worker on the Free plan. Each caller listened for 60 seconds and then went away.

| Work | Without its caller |
| --- | --- |
| **In an object,** a step every second | Went on to its end at ten minutes, in the same object throughout |
| **In an object,** a step every minute, as when a model is slow | The same |
| **In a Worker request,** as before | Its last step came about 25 seconds after the caller left. It was cancelled without a word |

**Not measured on Cloudflare:** a real AI provider, the way through the site Worker, and many runs at once.

**What it costs,** from the measurements of phase 0, on the Free plan's day of 13,000 GB-seconds: about 1,700 answers of a minute, or 170 of ten minutes, for the whole site. An object also has about 30 seconds of CPU, where a Worker request has 10 ms, which helps answers of many steps.

## What else was considered

| | Why not |
| --- | --- |
| **A queue** | The answer could not be streamed to the page, and the session would have to be in the message |
| **Workflows** | On the Free plan [10 ms of CPU an invocation](https://developers.cloudflare.com/workflows/reference/pricing/), and the session would be stored with each step |
| **An object for each run** | Stopping, following and deleting begin from a conversation, and would first have to look its run up |
| **The whole of tutor runs** | Saved steps, steering and board operations belong with boards |
