# Agents that prepare and manage

**Status, 25 December 2026: built, on the branch of phase 1.** It reshapes the MCP server that agents such as Claude and Codex connect to. [Access](access.md#agents) has the rule for its roles. How an agent writes a good lecture stays in [Preparing lectures with an agent](../authoring-with-agents.md).

## An agent is given access like a person (built)

**An agent is one more principal, beside people and groups.** It holds the same roles, at the same places, until the same kind of end date, and one rule decides for all of them. There are no roles or levels made for agents.

**It never reaches more than its person.** An action needs a role of the agent's and a role of the person's. When the person loses a role, their agent does too, at that moment. This is the [rule as it is built](access.md#agents).

| | Before | Now |
| --- | --- | --- |
| **When connecting** | *Read* or *Read and draft*, everywhere the person may | Everything I may do, or only the roles and places I choose |
| **Roles** | Two made for agents, which hold no publishing and nothing about people | The organization's own: *Author* at one course, *Group manager* of one group, or a role it made itself |
| **Afterwards** | Disconnect | Also change its roles or their last day, at any time |
| **Our own agent** | Teaches learners | [One assistant on every page](assistant.md), which teaches learners and helps staff with these same tools. Agents that people connect do not work on learners' boards |

### Who controls it

| Who | Can |
| --- | --- |
| **The person** | Choose its roles as it connects, and change them in Settings, in the dialog that gives a person a role. It offers only what they hold themself |
| **Whoever manages that person** | See their agents on the person's page with what each may do, and disconnect one. They cannot give one more |
| **The organization** | Decide in its settings whether people may connect agents at all, and the most of staff's work one may do, as a role. *Author*, say, keeps every agent from publishing. Set under *Settings* |

Three examples:

| Someone wants | They choose |
| --- | --- |
| An agent that drafts one course | *Author* at that course |
| An agent to study with | *Learner* at their courses |
| An agent that runs the site with them | Everything I may do |

### What has no tool

An agent works only through our tools, so some things stay with people whatever roles it holds. The Worker also refuses an agent's session there (`peoplesAlone`, `inPersonOnly`):

| Left to the person | Because |
| --- | --- |
| AI keys, passkeys, and links that invite or recover someone | A secret given to an agent is given to the company that runs it, and a link lets in whoever holds it |
| Saying whether agents are let in, and the most they may do | An agent would set its own limits |
| Deleting a member | It cannot be undone |
| Answering practice, exams and lesson questions | The answers are the learner's own work. An agent also waits while its person has a timed exam running |

**Who confirms an action?** The person does, in the agent they work with. Each tool says whether it only reads, and whether it can change what others see. Claude Code, for one, asks before it uses a tool unless the person has allowed it. So we need no page of our own to confirm changes.

**The risk, and what limits it.** An agent reads documents and web pages, and one could contain text that tells it to publish something or let someone in. If the person has told their agent never to ask, only its roles stop that, so the page suggests giving it what the work needs. The history names the agent beside the person for every change, publishing and access can be taken back, and what cannot be undone has no tool.

## What was wrong before

Found by connecting to the local site and preparing a lecture:

- An author's agent was sent 29 tools in 95 KB before it did anything, 61 KB of them the form of `write_lesson`. Now it is 24 in 29 KB.
- It could not create a course, a practice set or an exam, publish, or see people, groups or requests.
- `search_materials` found nothing in a course the author writes. Seven tools listed things, and none said for whom.
- Refusals were only a code.

Adding a tool for each call of the API would make more than 60. Anthropic's advice is a few tools shaped by the work, that [do several calls where that is one step](https://www.anthropic.com/engineering/writing-tools-for-agents).

## Rules

1. **One tool to list and one to open, whatever the thing is.** A tool of its own for each thing that is written, because each has its own form.
2. **Every tool is the organization's own API,** under the one access rule. A tool decides nothing.
3. **Answers use names beside ids,** and say what may be done with each thing (`can`), so no tool only describes the person.
4. **A refusal says what to do next** in a sentence, beside its code.
5. **The guide holds what is long.** A tool's description says what it does, and the guide how to do it well.

## The tools

| Tool | Does |
| --- | --- |
| **Look** | |
| `list` | What there is to study, to prepare or to manage: `to` says which, `what` says of what kind |
| `open` | One course, learning, lecture, practice set, exam, material, group or person as those who work on it see it, or who has access to a place |
| `search_materials`, `read_material` | Find a passage in what the person studies or writes, and read on, or read the sections a lecture cites |
| `checkpoint_questions` | The published questions a lecture's checkpoint can take |
| `guide` | How to do a thing well: a course, questions, and a lesson in topics |
| `check_lesson`, `view_page` | What the checks find, and a picture of a page |
| **Prepare** (drafts) | |
| `save_course`, `save_learning`, `save_module`, `save_lecture`, `save_exam` | Create one, or save it at the revision read |
| `save_practice_set` | The same, with its questions a batch at a time. A question that is changed keeps its place and its picture unless the call names others |
| `order_syllabus`, `write_lesson`, `correct_page`, `prepare_narration` | The order of a learning, the pages of a lesson, part of one page, and its voice |
| `save_material`, `write_material_sections`, `add_lesson_media` | A material with its text, and an image, animation or drawing for a lesson |
| **Manage** (what others notice) | |
| `publish` | Make drafts what learners see, or withdraw them, several of a learning at once |
| `set_access` | Give or end a role at a place, open an item to everyone or close it, decline a request |
| `save_group`, `save_settings` | Create or rename a group and change its members, and save a section of the settings |

**A tool says what it changes** (`changes` in [tool.ts](../../workers/src/mcp/tools/tool.ts)): nothing, drafts, or what others see (`shared`). A connected agent's client learns from it when to ask its person. [Our assistant](assistant.md#how-it-works) saves drafts with Undo, and leaves the last kind to a press.

**The assistant has `view_page` where its model reads pictures** (`picture`), and none of the tools that take files or whole texts (`outside`).

**`write_lesson` does not carry its form.** The guide has it, a kind at a time, with a whole page as an example. The Worker checks a page as strictly as before and answers each problem with its path.

**What a person studies and how they practise is theirs,** so a connected agent's `list` leaves out the courses, lectures and practice sets one studies. The assistant, which acts for the person in their own session, has them.

## In the code

| Place | Has |
| --- | --- |
| [workers/src/access/accounts/agents.ts](../../workers/src/access/accounts/agents.ts), [rule.ts](../../workers/src/access/sql/rule.ts) | A connection holds roles its person holds in full, or may do all they may. A list that looks roles up once finds what both hold |
| [workers/src/access/routes.ts](../../workers/src/access/routes.ts) | Routes that only a person may use (`member`, `inPersonOnly`), and those an agent may (`guarded`, or a permission) |
| [workers/src/mcp/](../../workers/src/mcp) | `look.ts`, `prepare.ts` and `manage.ts`, the tools; `tool.ts`, what a tool is, and what each refusal advises; `guide.ts`; `server.ts`, which offers a connected agent those its roles can use |

## How we test it

Tests connect an agent and work through these tools alone ([mcp.test.ts](../../workers/tests/mcp.test.ts)): one prepares and publishes a whole course from a material to an exam and lets a class in, and every tool's request is checked against the routes the Worker serves. After a change of the tools or the guide, connect an agent to the local site and have it write a lecture from a conversation.
