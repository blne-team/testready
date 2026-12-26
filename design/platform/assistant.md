# One assistant on every page

**Status: agreed on 25 December 2026. Steps 1 to 3 of the [order of work](#order-of-work) are built on the branch; boards are a plan.** It changes an earlier decision, that our own agent only teaches. Part of the [platform redesign](../platform-redesign.md).

TestReady is a learning system built around an agent. A button floats on every page, and whoever is signed in can ask it for anything they could do there themself: explain this step, find me something to practise, make a course from these files, let the evening class into lectures 1 to 10.

## What changes

| | Until now | Proposed |
| --- | --- | --- |
| **Our own agent** | A tutor, in a lecture, a board, practice and search, each with a conversation of its own | One assistant, everywhere, whose [job](#its-job-follows-from-the-page) is the one the page calls for |
| **Preparing and managing** | Only through an agent someone connects, such as Claude or Codex | The assistant too. Connected agents stay for those who prefer their own |
| **Tools** | The tutor's, and separately those for connected agents | One set for both. The tutor's drawing, mistakes and skills join it |

## Its job follows from the page

| When the person is | It is | It does | It never |
| --- | --- | --- | --- |
| **Learning:** a lecture, a board, a course | Their **tutor** | Explains the step they are at, asks back, draws on the board, checks their working. It follows the course's teaching guide | Answers a lesson's question for them |
| **Practising:** a question, results, mistakes | Their **coach** | Before an answer, a hint. After it, why it was right, or where the reasoning went wrong, and what to try next | Shows the key before they answer, or speaks during a timed exam |
| **Preparing:** a course, a lecture, questions, materials | The **teacher's assistant** | Drafts lectures, questions and exams from their materials, checks a lesson, says what is missing | Publishes by itself |
| **Managing:** people, groups, access, settings | The **office's assistant** | Finds people, says who can reach what and why, prepares a change | Changes what others can reach without the person's press |
| **Anywhere else,** such as Home | A **guide** | Says what to study next, finds things and opens them | |

**One conversation can cross jobs.** A teacher who studies someone else's course has a tutor there, and their assistant back in their own. The job sets how it speaks and which tools come first. What it may do is always the person's own access, never the job.

**Built in** [assistant](../../workers/src/assistant). A question names the place it is asked from (`assistantPlace` in [assistant.ts](../../packages/shared/src/assistant/assistant.ts)), and the place gives the job.

| Part | Is |
| --- | --- |
| `context.ts` | What the page shows, read through the person's own API. The browser sends only where they are, never what is there |
| `instructions.ts` | How each job is done |
| `tools.ts` | [The tools of connected agents](agents.md#the-tools), and the person's own learning and mistakes |
| `changes.ts` | What it changed and how that is undone, and what it proposes |
| `waiting.ts` | Keeps the answer of a question that waits ([below](#what-does-not-change)) |
| `links.ts` | Keeps a reply's links to pages it was told of |
| `run.ts`, `conversations.ts` | The run, and what is kept of it |
| `conversation-run.ts`, `answering.ts` | Where it runs: in an object of the conversation, so that [an answer goes on when its page is closed](assistant-runs.md) |

## How it works

**It acts as the person, with nothing of its own.** Each [tool](agents.md#the-tools) is a request to the organization's own API. A connected agent makes it in its own session, and the assistant in the person's. So one access rule decides, a learner's assistant finds no tool for managing, and the history says that the assistant did it for them.

**The page tells it where they are,** and so which job it has. It receives the page's address and what is open or selected on it. "Explain this" works in a lecture, and "add her to the class" on someone's page. It reads the rest with its tools.

**It shows, rather than tells.** What it changed is a card in the conversation, with a link and Undo, and the page beside it reads itself again. Pointing at a part of a page and drawing on a board come with boards.

| What it does | How |
| --- | --- |
| Reading, searching, explaining, opening a page | At once |
| Drafts | At once, with Undo |
| What others see or can reach: publishing, roles, groups, settings | It shows exactly what will change, and the person presses the button |
| Deleting, inviting, recovering accounts, AI keys | It opens the right page, and the person does it |

**Undo puts back what was there before its first change of a thing in that answer.** It is refused once somebody else has touched the thing since, and a course, learning or module is only taken away while nothing else was put in it. So undoing never costs anyone work. The pictures it took away are kept while they can be put back (`assistant_change_files`), which ends with the run's record.

**It looks at the lesson pages it writes,** where its model reads pictures, and corrects a part of one without writing the rest again ([how](../authoring-with-agents.md#3-a-way-to-see-the-lesson-built)). Each picture is paid for again with every request that follows, so only the latest `assistantLimits.toolPictures` stay in the conversation.

**A longer allowance for work.** An answer that may change something can make 40 model requests, one that only talks 8 (`assistantLimits`). If it stops half way, what it changed stays in sight with its Undo.

**Confirming is the Worker's rule, not the model's.** A document it reads could tell it to publish something. A change of the third kind is stored as a suggestion, and only the person's own press carries it out.

## What does not change

- **It never answers for the learner.** In practice, exams and lesson questions it hints. It sleeps during a timed exam.
  - **The Worker keeps this, not the model.** Told that a question waits, a small model still gave its answer now and then. So the model is told neither the options nor the key, and its reply is compared with the solution before the person sees any of it. One that gives it away is asked for again as a hint, and after that refused.
  - The comparison finds the right words or number. It does not find an answer said in other words, and a written answer has no one form to look for.
- **A course's guide, the skills and the organization's instructions** still decide how it teaches.
- **pi stays the only agent loop,** and there is one store of conversations.
- **It costs tokens.** The [daily allowance](organizations.md#which-model-and-allowance-a-learner-gets) covers everything it does. Where there is no model, there is no button.

## Where it sits

Tried out in a clickable prototype first, on five pages and on a phone, and built in [assistant](../../frontend/src/assistant). A page says what is open on it with `useAssistantPlace`.

**What others have learned.** We looked at how learning sites and work tools place theirs in December 2026.

| Who | Does | What we take |
| --- | --- | --- |
| **Khan Academy** | A chat icon and a *Tutor Me* button at the lower right. In a two-year trial in 18 schools, [96% of students tried it, but the median student messaged it in only 17% of the sessions in which they made a mistake](https://doi.org/10.26300/kner-hv33). Gains were like those of the same practice without AI. It now sits [inside the practice problems and asks students to explain their thinking](https://blog.khanacademy.org/khanmigos-first-chapter-changed-how-i-think-about-ai-a-note-from-sal-khan/) | A button is not enough. Help comes to where the mistake is, and speaks first |
| **ClassroomIO** (open source) | [A panel that the page makes room for, which can pop out into a window](https://github.com/classroomio/classroomio/pull/1521). On phones the panel only | The panel beside the page. No window: it covers what it explains, and brings dragging and resizing |
| **Notion** | [A round button in the lower corner; the chat beside the page or over it](https://www.notion.com/help/notion-agent) | One place for the button on every page |
| **Moodle's assistants** | A button and a drawer that know the page. [One is off, by the server's own check, during a quiz](https://github.com/saylordotorg/moodle-local_ai_course_assistant) | The same during a timed exam, which [the access rule](access.md#agents) already has |

**So there are three ways in:**

1. **The button,** in the lower corner of every page, with a key to open it. It says which job it has: *Ask your tutor*. On phones it is an icon above the bar.
2. **At the thing itself.** A line on the board, a passage or a question offers *Ask about this*, and the question starts from it.
3. **After a mistake, it speaks first,** inside the question and not in the panel: *Not quite. How did you get 12 Ω?* with one or two likely ways, *I guessed* and *Just show me why*. Any of them goes on in the panel. Going on to the next question is as easy as ever.

Elsewhere it does not speak first. A greeting on every page is noise.

**The panel is beside the page, never over it.** On wide screens the page makes room and it stays open from page to page. On phones it is a sheet over the lower two thirds, so what it explains is still in view, and it does not raise the keyboard until the person taps the field. It shows what a question is about (*About: Step 7, Ohm's law*), which can be taken off. It opens with a few things people do on this page, not with an empty box.

**One list of conversations,** in the panel's heading, with the switch that says whether the organization may look at copies of them. One begun in a lecture still opens there.

**We keep our own chat view.** [assistant-ui](https://www.assistant-ui.com/docs/vue) for Vue is at 0.0.9, CopilotKit needs its own server runtime, and Ant Design X needs Ant Design. The panel is built from our own kit. pi runs the loop, as before.

**How we will know it helps:** how often a wrong answer is talked through, and whether that question is later answered right without help.

## Order of work

| Step | Delivers | Done when |
| --- | --- | --- |
| **1. The button** | The tutor and its conversations move to organizations as this one assistant: the button and panel on every page, *Ask about this*, and the first word after a mistake, as tutor, coach and guide. It replaces the separate tutor panels and the Search page | A learner asks about a lecture step, gets a hint in practice and help with the mistake after it, then on Home asks what to do next |
| **2. The teacher's assistant** | The pages of Teach, and [one set of tools](agents.md#the-tools) for it and for connected agents: courses, lectures, questions, drafts with Undo | An author has it draft a lecture from a PDF, and Claude does the same over MCP |
| **3. The office's assistant** | Suggestions of changes others see, with the button that carries them out | "Open lectures 1 to 10 to the evening class" is one request and one press |
| **4. Boards** | The learner's board as [a place they work on together](learning-with-agents.md) | As described there |

**A picture and a voice.** Where the person's model reads pictures, they attach or paste one with a question. The browser makes it fit `assistantLimits.pictureBytes`. It is stored for them alone, counts toward their files, goes to the model with the question and with the next few, and is deleted with the conversation ([conversation-pictures.ts](../../workers/src/teaching/conversation-pictures.ts)). Where the organization has transcription, they may say a question of up to a minute. Its words come into the box for them to change and send, so any text model can answer it, and the recording is kept nowhere ([speech.ts](../../workers/src/assistant/conversations/speech.ts)).

**Not there yet,** though the released site has it: sending a file, reading a reply aloud, adding to a question while it is answered, sharing a reply with the staff, and trying a skill or a guide before it is used. Drawing comes with boards. A lesson's own question does not speak first after a mistake yet; its *Ask about this* does the same with one press.

**Nor is there a page for staff to look at kept replies,** nor one that counts how much it helps.

## To settle

Does every organization get it, or may one keep it to staff or to learners? This proposes the same place that gives a group its model, where an allowance of 0 turns it off.
