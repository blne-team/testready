# One assistant on every page

**Status: agreed on 25 December 2026. Step 1 of the [order of work](#order-of-work) is under way; nothing is built yet.** It changes an earlier decision, that our own agent only teaches. Part of the [platform redesign](../platform-redesign.md).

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

**This is how the tutor is built already.** Each kind of conversation registers its rules, context and tools (`tutorKind`), with one for learning and one for practice. Preparing and managing join as two more, and searching becomes a tool of them all.

## How it works

**It acts as the person, with nothing of its own.** Each [tool](agents.md#the-tools) is a request to the organization's own API. A connected agent makes it in its own session, and the assistant in the person's. So one access rule decides, a learner's assistant finds no tool for managing, and the history says that the assistant did it for them.

**The page tells it where they are,** and so which job it has. It receives the page's address and what is open or selected on it. "Explain this" works in a lecture, and "add her to the class" on someone's page. It reads the rest with its tools.

**It shows, rather than tells.** It can open the page something is on, point at a part of it, and draw on a board. What it changed is a card in the conversation, with a link and Undo.

| What it does | How |
| --- | --- |
| Reading, searching, explaining, opening a page | At once |
| Drafts, the person's own boards, notes and materials | At once, with Undo |
| What others see or can reach: publishing, roles, groups, settings | It shows exactly what will change, and the person presses the button |
| Deleting, inviting, recovering accounts, AI keys | It opens the right page, and the person does it |

**Confirming is the Worker's rule, not the model's.** A document it reads could tell it to publish something. A change of the third kind is stored as a suggestion, and only the person's own press carries it out.

## What does not change

- **It never answers for the learner.** In practice, exams and lesson questions it hints, and it gets no key it may not show. It sleeps during a timed exam.
- **A course's guide, the skills and the organization's instructions** still decide how it teaches.
- **pi stays the only agent loop,** and there is one store of conversations.
- **It costs tokens.** The [daily allowance](organizations.md#which-model-and-allowance-a-learner-gets) covers everything it does. Where there is no model, there is no button.

## On the page

- **A button at the bottom corner,** above the bar on phones, and a key to open it. It moves aside for a lesson's controls.
- **On wide screens a panel beside the page,** which stays open from page to page, so they can look at both. On phones, a sheet.
- **It opens with a few things people do on this page,** not with an empty box.
- **One list of conversations.** One begun in a lecture still opens there, and keeps its place in the learning.

## Order of work

| Step | Delivers | Done when |
| --- | --- | --- |
| **1. The button** | The tutor and its conversations move to organizations as this one assistant: the panel on every page, where the person is, as tutor, coach and guide. It replaces the separate tutor panels and the Search page | A learner asks about a lecture step, gets a hint in practice and help with the mistake after it, then on Home asks what to do next |
| **2. The teacher's assistant** | One set of tools: steps 3 and 4 of [agents](agents.md#order-of-work), used by both: courses, lectures, questions, drafts with Undo | An author has it draft a lecture from a PDF, and Claude does the same over MCP |
| **3. The office's assistant** | Suggestions of changes others see, with the button that carries them out | "Open lectures 1 to 10 to the evening class" is one request and one press |
| **4. Boards** | The learner's board as [a place they work on together](learning-with-agents.md) | As described there |

## To settle

Does every organization get it, or may one keep it to staff or to learners? This proposes the same place that gives a group its model, where an allowance of 0 turns it off.
