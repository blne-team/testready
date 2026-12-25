# Answers that outlive the page

**Status: proposed on 25 December 2026, and [measured](#what-step-1-showed) the same day. Nothing here is built.** It takes one part of [tutor runs](board-rooms.md#tutor-runs), planned with live boards, and builds it for [the assistant](assistant.md) now. Part of the [platform redesign](../platform-redesign.md).

## The problem

An answer runs in the Worker request that asked for it. While the page is open it may take its ten minutes (`assistantLimits.runMs`). Once the page is gone, Cloudflare lets the request go on for [30 seconds](https://developers.cloudflare.com/workers/runtime-apis/context/) and then cancels it, without telling our code. So when a teacher asks for a lecture and closes the tab:

- the drafts written so far stay, but no turn shows them, and nothing offers Undo;
- the run never ends in D1, so the conversation answers `assistant_busy` until ten minutes after it began;
- the tokens are spent.

A page that comes back while an answer is still being written does not find it either: it shows the conversation without it.

## The proposal

**The same code runs in a Durable Object, one for each run.** The route hands its request to the object, and the object answers it with the application's own handler. The loop, the tools, the access rule and the events stay as they are. What changes is who keeps the work alive: an object is not cancelled when its caller goes. For Workers with our compatibility date, [pending work keeps an object running with no client connected](https://developers.cloudflare.com/changelog/post/2026-10-01-pending-io-keep-alive/), up to 15 minutes for each operation.

```mermaid
sequenceDiagram
  actor P as Page
  participant W as Worker
  participant R as Run (Durable Object)
  participant D as D1
  P->>W: Question
  W->>R: The same request
  R->>D: begin
  R-->>P: Events, through the Worker
  Note over P: The tab closes
  R->>R: Goes on
  R->>D: Turn, changes and usage
  P->>W: Opens the conversation again
  W-->>P: Its turns, and the run that goes on
  P->>W: Follow that run
  R-->>P: What was said so far, then the rest
```

| Part | How |
| --- | --- |
| **Asking** | `POST …/conversations/:id/turns` goes to the object named by the organization and the question's id, so a question sent twice reaches the same run |
| **Coming back** | A conversation names its unfinished run. `GET …/runs/:id/events` sends the events so far, which the object holds in memory, and then the rest |
| **Stopping** | Reaches the object at once. D1 still says whether a run may go on, since access can end and an exam can begin |
| **Deleting a conversation** | Stops its run first, so that the conversation does not come back with the answer |
| **A restart** | The run ends there. Every half minute an alarm looks for the run in memory. If it is gone, the object closes it in D1: a turn with what it changed, or a failure |

**The person's session is never stored.** The tools act in it, and D1 holds only its digest. The object has the token in memory, from the request, and keeps only the digest for closing a run after a restart.

**So a run is not resumed after a restart.** Resuming needs the token on disk, and every tool call made safe to repeat. Restarts are rare: in [phase 0](board-rooms.md#what-phase-0-showed) a deployment let a run finish. Live boards can add saved steps to the same object later.

## What it costs

From the measurements of phase 0, on the Free plan's day of 13,000 GB-seconds: about 1,700 answers of a minute, or 170 of ten minutes, for the whole site. An object also has about 30 seconds of CPU, where a Worker request has 10 ms, which helps answers of many steps.

## What else was considered

| | Why not |
| --- | --- |
| **A queue** | The answer could not be streamed to the page, and the session would have to be in the message |
| **Workflows** | On the Free plan [10 ms of CPU an invocation](https://developers.cloudflare.com/workflows/reference/pricing/), and the session would be stored with each step |
| **Closing cut-off runs sooner, and nothing else** | The conversation would be free again and the drafts could be undone, but the answer is still lost |
| **The whole of tutor runs now** | Saved steps, steering and board operations belong with boards |

## Order of work

| Step | Done when |
| --- | --- |
| **1. Measure** (done). A throwaway object on the real plan, whose caller leaves after a minute | It finishes ten minutes of waiting and streaming with nobody connected |
| **2. Move the run.** The object, its alarm and Stop | The tab closes during an answer of several minutes, and its turn is there with Undo |
| **3. Come back.** The unfinished run in a conversation, and its events | A reloaded page goes on showing the answer as it is written |

## What step 1 showed

Measured on 25 December 2026 with a throwaway Worker on the Free plan, since deleted. Each caller listened for 60 seconds and then went away.

| Work | Without its caller |
| --- | --- |
| **In an object,** a step every second | Went on to its end at ten minutes, in the same object throughout |
| **In an object,** a step every minute, as when a model is slow | The same |
| **In the Worker request,** as today | Its last step came about 25 seconds after the caller left. It was cancelled without a word |

So a run can begin in the request that asks for it, and needs no stored token. **Not measured:** a real AI provider, the way through the site Worker, and many runs at once.

Each deployed site needs the object's binding and its first migration in its Wrangler configuration.

## To decide

- **Whether to build it now.** It brings the first Durable Object into the application, which the plan has in phase 3.
