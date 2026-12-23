# Learning with agents

**Status: agreed direction, not built.** Part of the [platform redesign](../platform-redesign.md). It extends the tutor in [Learning §7](../learning.md#7-the-tutor) and the [board conversation](../board-conversation.md). Lessons, practice and grading stay as they are.

A board becomes a place where a learner and an agent work on the same thing. The learner does the learning. The agent looks, marks, asks and explains, then hands the work back.

## What the evidence says

- **Help that gives answers can harm.** In a high-school mathematics experiment, students using a plain chatbot did 48% better in practice but 17% worse than the control group on a later exam without it. A version built to give hints instead of answers did 127% better in practice, and its exam results were about level with the control group. ([Bastani et al., PNAS 2025](https://www.pnas.org/doi/10.1073/pnas.2422633122))
- **A well-designed tutor can help.** In a Harvard physics course, 194 students learned more, in less time, with an AI tutor than in an active-learning class covering the same material. ([Kestin et al., Scientific Reports 2025](https://www.nature.com/articles/s41598-025-97652-6))

Neither study tested a shared board, so they support the direction, not this design. We take one rule from them: **the learner does the next step whenever they can.**

## The loop

```mermaid
flowchart LR
  O[Observe<br/>what changed on the board] --> D[Decide<br/>the smallest useful help]
  D --> A[Act<br/>mark, draw, ask or explain]
  A --> H[Hand back<br/>a task for the learner]
  H --> W[Learner works<br/>on the board]
  W -->|submits, asks<br/>or needs help| O
```

**An agent acts only when asked:** by a question, or by a task the learner hands it. It does not watch the board and interrupt. Watching would spend tokens all the time and take over thinking the learner should do.

## Who may change what

| Item on the board | Learner | Agent in *Suggest* | Agent in *Work with me* |
| --- | --- | --- | --- |
| A new item | Adds it | Suggests it | Adds it |
| Something the learner made | Changes it freely | Suggests a change | Suggests a change |
| Something the agent made that nobody has touched since | Changes it freely | Suggests a change | Changes it |
| Something the agent made that the learner has changed | Changes it freely | Suggests a change | Suggests a change |
| A task for the learner | Adds, starts, submits or dismisses it | Adds it directly | Adds it directly |
| A lesson page | Draws around it | Marks around it | Marks around it |

The learner chooses the mode for each board, and the choice is kept with the board. *Suggest* is the default. Connected agents always work in *Suggest* until the learner turns on *Work with me* for that agent and board.

**Suggestions come in small named sets,** such as "Marked step 3" or "Two example forces". Each can be accepted or rejected alone, or all at once. Today's single proposal per turn becomes one or more sets.

```mermaid
stateDiagram-v2
  [*] --> Open : agent suggests a set
  Open --> Accepted : learner accepts
  Open --> Rejected : learner rejects
  Open --> Outdated : target item changed
  Outdated --> Open : suggested again
  Outdated --> Rejected : learner dismisses it
  Accepted --> Undone : learner undoes it
  Undone --> Accepted : learner redoes it
```

A set becomes outdated when an item it would change was edited or removed in the meantime. Accepting a set makes its items ordinary board items. The person who accepted a set can undo it, like their own changes. They keep their author, the run that made them and the sources they rest on.

## Tasks

A task is a board object. It says who does what next, so the board itself shows where the work stands.

| Part | Content |
| --- | --- |
| Title | "Fix the sign in step 3" |
| Assignee | The learner, the tutor or a connected agent |
| About | The items it concerns, outlined on the board when the task is selected |
| Kind | `check`, `retry` or `explain` for the three workflows below, or `free` for anything else |
| State | As below |

```mermaid
stateDiagram-v2
  [*] --> Open
  Open --> Working : assignee starts
  Working --> Submitted : handed in
  Working --> Open : run stopped
  Working --> Done : missed question answered right
  Submitted --> Working : needs another try
  Submitted --> Done : checked, or accepted by the learner
  Open --> Dismissed : learner removes it
  Working --> Dismissed
```

- Only the learner dismisses a task. An agent can add tasks for the learner only as a result of being asked, and at most three at a time.
- A task handed to an agent starts a tutor run. It uses the daily allowance like any question.
- A state change is a board operation, so it is attributed and can be undone.
- Tasks are the one thing an agent adds without a suggestion, even in *Suggest*. They change nothing the learner made.

## Three workflows

They build on tutor skills that already exist: [check-my-working](../../tutor-skills/check-my-working/SKILL.md), [review-mistakes](../../tutor-skills/review-mistakes/SKILL.md) and [teach-it-back](../../tutor-skills/teach-it-back/SKILL.md).

### Check my working

```mermaid
sequenceDiagram
  actor L as Learner
  participant B as Board
  participant T as Tutor
  L->>B: Writes a solution, selects it, chooses "Check this"
  B->>T: Task: check, about the selected items
  T->>B: Reads the selection and what is near it
  alt A step is wrong
    T->>B: Suggests a mark on the first wrong step and a question
    T->>B: Task for the learner: "Try this step again"
    L->>B: Corrects the step and submits the task
    B->>T: Checks only what changed
  else Everything holds
    T->>B: Says what makes it right, and marks the task done
  end
```

The tutor stops at the first mistake that changes the result. It does not write the corrected step. If the learner asks to be shown, it works a similar example instead.

### Retry my mistakes

1. The learner opens a Mistake board. It is laid out as today from their open mistakes: the question and their answer, without the key.
2. Each mistake becomes a `retry` task for the learner.
3. The learner works on the board and asks for a hint if needed.
4. They answer the question itself through practice, where the Worker grades it. A right answer closes the mistake. The board then marks the task done, when the learner returns to it or next opens it. The tutor's opinion never does.

### Teach it back

1. The learner chooses a topic and explains it on the board in words, drawings or speech.
2. They submit the `explain` task to the tutor.
3. The tutor marks what is sound, then the most important gap, and asks one question about it.
4. The learner revises. The task is done when the learner says so.

## In a lesson

- How a lesson itself is presented, with its timing, checks and focus, has [its own proposal](../lesson-presentation.md).
- The learner's layer and the lesson pages stay separate. Agents never change an author's page.
- **At an unanswered question stop,** the tutor receives the question but not its choices or answer, as today. It can hint and set a smaller task. It cannot complete the stop.
- **During a timed exam,** every tutor and connected agent is paused for the learner in that organization until they submit or time runs out. This is new: today only the exam's own questions are withheld. A run already under way stops before its next model request. A connected agent already on an open board may take up to 60 seconds to be stopped.

## Connected agents

A learner's own agent, such as Claude or Codex, can work on their boards once they allow *Work on my boards* ([consent](access.md#agents)).

| Tool | Does |
| --- | --- |
| `list_boards` | Lists boards the agent may use |
| `read_board` | Reads items and tasks, whole or near a place |
| `read_board_changes` | Reads what changed since a point |
| `suggest_board_changes` | Suggests a named set of operations |
| `apply_board_changes` | Changes the board directly. Refused unless *Work with me* is on for this agent |
| `update_task` | Starts or submits a task assigned to it |

It sees the same board as the tutor and follows the same rules. TestReady cannot limit what someone else's agent says outside the board, so it also receives no answer keys and no unanswered question's choices.

## One tutor, several skills

Checking, coaching, quizzing and explaining are skills of one tutor. We do not run a team of agents that talk to each other: it would multiply cost, and the learner would have several voices to follow. A connected agent is separate because the learner brought it.

## The screens

### Desktop

![A board on a wide screen, with a suggestion, a task and the tutor's activity](figures/board-desktop.svg)

1. **Header:** the board, who is on it, and the agent's mode.
2. **The board:** suggestions have a dashed outline and a label with Accept and Reject. An agent's items carry a small badge.
3. **Tasks:** listed in order. Selecting one moves to its items.
4. **Activity:** what the tutor is doing now, with Stop. *Undo tutor's changes* reverses one run.
5. **Input:** the same tutor input as today, with *Check this* when something is selected.

### Phone

![The same board on a phone: board, suggestion sheet and tasks](figures/board-phone.svg)

The board fills the screen. Suggestions open as a sheet at the bottom, one set at a time. Tasks and conversation share a second sheet. Pinching and dragging still move the board.

### Accessibility

- Suggestions, tasks and activity are ordinary HTML lists in reading order, next to the canvas.
- A finished run is announced once. Individual strokes are not.
- Every action has a button. Nothing depends on dragging, colour or hover alone.
- With reduced motion on, agent items appear without animation.

## When things go wrong

| Situation | What the learner sees |
| --- | --- |
| Learner presses Stop | The run ends. Sets already suggested stay. In *Work with me*, changes already made stay, with *Undo tutor's changes* offered |
| Learner closes the tab | The run finishes. The result is there on return |
| Agent wants to change an item the learner just edited | Its change is refused, it reads the item again and suggests anew |
| Daily allowance runs out in a run | The run stops after the current step and says so. The task goes back to Open |
| The connection drops | The learner keeps drawing for up to two minutes, with a notice after a few seconds. Changes are sent on reconnection. After two minutes the board is read-only until it reconnects |
| The tutor is wrong | Reject, undo, or share the turn with the organization as today |

## Several people on one board

This ships last and starts switched off for each organization.

- The board's owner shares it with named members, as *Board editor* or *Board viewer*.
- Everyone needs access to the learning the board belongs to. Someone who cannot read a source does not see tutor items that rest on it.
- Agents act for the person who asked, with that person's permissions and allowance. A viewer cannot ask. A run can suggest a change to anyone's item. Only that item's author or the board's owner can accept it.
- Each person undoes only their own changes. The owner can remove anything.

## How we will know it works

| Question | Measure |
| --- | --- |
| Do learners finish what the agent hands back? | Tasks done, dismissed and left open |
| Are suggestions useful? | Sets accepted, rejected and undone |
| Does it lead to learning? | Whether a missed question is later answered right in practice without the tutor |
| Is the cost acceptable? | Tokens per task and per learner a day |

These are counts per organization with no board content. They do not claim mastery. Before phase 4 ships, a small group of learners tries the three workflows.
