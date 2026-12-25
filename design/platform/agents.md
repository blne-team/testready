# Agents that prepare and manage

**Status: proposal, 25 December 2026. Step 1 of the [order of work](#order-of-work) is built, nothing else.** It reshapes the MCP server that agents such as Claude and Codex connect to. It replaces *Connected agents* in [Learning with agents](learning-with-agents.md#connected-agents) and *Agents* in [Access](access.md#agents). How an agent writes a good lecture stays in [Preparing lectures with an agent](../authoring-with-agents.md).

## An agent is given access like a person

**An agent is one more principal, beside people and groups.** It holds the same roles, at the same places, until the same kind of end date, and one rule decides for all of them. There are no roles or levels made for agents.

**It never reaches more than its person.** An action needs a role of the agent's and a role of the person's. When the person loses a role, their agent does too, at that moment. This is the [rule as it is built](access.md#agents).

| | Today | Proposed |
| --- | --- | --- |
| **When connecting** | *Read* or *Read and draft*, everywhere the person may | Everything I may do, or only the roles and places I choose |
| **Roles** | Two made for agents, which hold no publishing and nothing about people | The organization's own: *Author* at one course, *Group manager* of one group, or a role it made itself |
| **Afterwards** | Disconnect | Also give or end a role, or set its last day, at any time |
| **Our own tutor** | Teaches learners | The same. Agents that people connect do not work on learners' boards |

### Who controls it

| Who | Can |
| --- | --- |
| **The person** | Choose its roles as it connects, and change them in Settings, in the dialog that gives a person a role. It offers only what they hold themself |
| **Whoever manages that person** | See their agents on the person's page with what each may do, end a role, or disconnect one. They cannot give one more |
| **The organization** | Decide in its settings whether people may connect agents at all, and the most an agent may be given, as a role. *Author*, say, keeps every agent from publishing |

Three examples:

| Someone wants | They choose |
| --- | --- |
| An agent that drafts one course | *Author* at that course |
| An agent to study with | *Learner* at their courses |
| An agent that runs the site with them | Everything I may do |

### What has no tool

An agent works only through our tools, so some things stay with people whatever roles it holds:

| Left to the person | Because |
| --- | --- |
| AI keys, passkeys, sign-in and recovery links | A secret given to an agent is given to the company that runs it |
| Deleting a member | It cannot be undone |
| Answering practice, exams and lesson questions | The answers are the learner's own work. An agent also waits while its person has a timed exam running |

**Who confirms an action?** The person does, in the agent they work with. Each tool says whether it only reads, and whether it can change what others see. Claude Code, for one, asks before it uses a tool unless the person has allowed it. So we need no page of our own to confirm changes.

**The risk, and what limits it.** An agent reads documents and web pages, and one could contain text that tells it to publish something or let someone in. If the person has told their agent never to ask, only its roles stop that, so the page suggests giving it what the work needs. The history names the agent beside the person for every change, publishing and access can be taken back, and what cannot be undone has no tool.

## What is wrong today

| | Found on 25 December 2026, by connecting to the local site and preparing a lecture |
| --- | --- |
| **Gaps** | An agent cannot create a course, a practice set or an exam, publish anything, or see people, groups or requests |
| **Little control** | The choice is made once, for everything the person can reach. An agent cannot be kept to one course |
| **An author cannot search their own materials** | `search_materials` answers only what a learner may open, so it found nothing in a course the author writes |
| **Seven tools that list** | Four answered an author with nothing, and none says which is for whom |
| **Too much to read** | An author's agent is sent 29 tools in 95 KB before it does anything. `write_lesson` alone is 61 KB, the form of every kind of object |
| **Bare refusals** | A wrong form is explained well. Other refusals are only a code, such as `management_conflict`, `lesson_view_unavailable` or `ai_unavailable` |

Adding a tool for each remaining call of the API would make more than 60. Anthropic's advice is a few tools shaped by the work, that [do several calls where that is one step](https://www.anthropic.com/engineering/writing-tools-for-agents).

## Rules

1. **One tool to list and one to open, whatever the thing is.** A tool of its own for each thing that is written, because each has its own form.
2. **Every tool is the organization's own API,** under the one access rule. A tool decides nothing.
3. **Answers use names beside ids,** and say what may be done with each thing (`can`), so no tool only describes the person.
4. **A refusal says what to do next** in a sentence, beside its code.
5. **The guide holds what is long.** A tool's description says what it does, and the guide how to do it well.

## The tools

24 in place of 29, for everything.

| Tool | Does | Replaces |
| --- | --- | --- |
| **Look** | | |
| `list` | Courses, learnings, materials, practice sets, exams, groups, people, roles or requests, by title and by course | Seven tools |
| `open` | One of these, or a lecture, with what is still missing | `get_learning`, `get_lecture`, `list_questions` |
| `search_materials`, `read_material` | Find a passage in what the person studies or writes, and read on, or read cited sections | `read_sections` too |
| `guide` | How to do a thing well: lessons as now, and new topics for questions, exams, courses and managing | `lesson_guide` |
| `check_lesson`, `view_page` | As now | |
| **Prepare** | | |
| `save_course`, `save_learning`, `save_module`, `save_lecture` | Create one, or save it at the revision read | Four tools, and the course is new |
| `order_syllabus`, `write_lesson`, `prepare_narration` | As now. `write_lesson` takes its pages without their whole form | |
| `save_material`, `write_material_sections` | As now, a private material included | `add_own_material` too |
| `save_practice_set`, `save_exam` | Questions with their answers and feedback, in batches, and an exam drawn from them | New |
| `add_lesson_media` | An image, an animation or a drawing prompt | Three tools |
| **Manage** | | |
| `publish` | Make drafts what learners see, or withdraw them, several of a learning at once | New |
| `set_access` | Give or end a role at a place, open an item to everyone or close it, answer a request | New |
| `save_group`, `invite_person` | Create a group or change its members, and invite someone | New |
| `save_settings` | A section of the organization's settings | New |

**`write_lesson` without its form** brings the list down to about 35 KB. The guide has the form, a kind at a time, with a whole page as an example. The Worker checks a page as strictly as now and answers each problem with its path. An agent that wrote its first lesson from the guide alone was refused 25 times, all for names the guide did not give. Those are now in it, and we [measure this again](#order-of-work).

## In the code

| Place | Change |
| --- | --- |
| `workers/src/access/` | The rule stays. A connection is given the chosen roles, and its person may change them |
| `workers/schema.sql` | The three agent roles and the kind *agent* of roles go. An agent may hold general roles, and *Personal* at its person's own space. Two settings of the organization are new |
| `workers/src/access/routes.ts` | Routes that only a person may use stay so (`member`), but for those a tool needs |
| `workers/src/mcp/` | `server.ts` splits into the server and one file for each group of tools. `lesson-guide.ts` becomes the guide with its topics |
| The consent page, Settings, a person's page | Show and change an agent's roles with the dialog there is. The consent page says that what the agent reads, people's names included, goes to the company that runs it |
| [AGENTS.md](../../AGENTS.md) | Its rule against publishing by agents changes to the list above |

## Order of work

The test of each step is the same: **we connect an agent to the local site and run it from a conversation.**

| Step | Delivers | Done when |
| --- | --- | --- |
| **1. Connect** (built) | The local site accepts an agent, and has a browser for `view_page` | Today's tools answer, and what gets in the way is [written down](#what-is-wrong-today) |
| **2. Access** | Ordinary roles for agents, chosen as they connect, changed later, and limited by the organization | An agent with *Author* at one course can write there and nowhere else, and loses it when its person does |
| **3. Fewer tools** | `list`, `open`, the merged tools, a search that includes what one writes, refusals that say what to do, and `write_lesson` without its form | The agent writes a lecture in half the reading, with no more refusals than before |
| **4. Whole courses** | `save_course`, `save_practice_set`, `save_exam`, `publish` and their guide | A course with a material, two lectures, questions and an exam is prepared and published from one request |
| **5. Managing** | `set_access`, `save_group`, `invite_person`, `save_settings` | "Make a group for the new class, and open lectures 1 to 10 to it" is done in a conversation |
