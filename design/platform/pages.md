# Pages and the API they need

**Status: the rules are built into the API moved so far. The pages of Learn are built (Home, Explore, courses, lectures, mistakes, practice, exams, records), people, groups, roles, AI and settings in Manage, and courses with everything in them in Teach. [The assistant](assistant.md) is on every page. Reviews, a place's own access page and Platform follow. 25 December 2026.** What each page is for, what it shows, and so what the API must answer. It leads the API: a call exists because a page, an agent or a script needs it. Part of the [platform redesign](../platform-redesign.md). Who may do what is in [access](access.md).

## Three areas

People come with one of three intentions, and roles already separate them. The sidebar shows the organization, then the pages of each area the person can use at all.

| Area | For | Holds |
| --- | --- | --- |
| **Learn** | Learners | Home, Explore, practice, exams, records |
| **Teach** | Authors and reviewers | Collections with everything in them, and what waits for review |
| **Manage** | Administrators | People, groups, roles, AI, records and the organization's settings |

Today's one manager workspace mixes the last two, so an author meets settings that are not theirs. Operators have a fourth area, **Platform**, outside any organization. A collection's own access belongs to *Teach*: it is part of running the collection.

## The pages

Each opens with one read. Lists longer than a page go on from there.

| Page | The person wants to | The read answers | They can |
| --- | --- | --- | --- |
| **Home** | Go on where they stopped | The board they left at the step they left it, their last seven days, what waits for them (mistakes to retry, an exam to take or finish, suggestions on their boards), and their courses with progress ([courses.md](courses.md)) | Continue, open one of these, take one off |
| **Requests** (Manage) | Let people in | [opening-content.md](opening-content.md) says | Give a role, decline |
| **Explore**, **a course** | Find something to study, and see all of it | [courses.md](courses.md) says | Search, choose a subject, add to Home, go on |
| **A learning** | Choose what to study next | Its modules and lectures with where they are in each, how many mistakes are open, their boards and materials in it, results | Start a lecture, make a board, ask the assistant |
| **A lecture** | Learn it | The lesson's first pages, their place, their board | Answer, draw, ask, send feedback |
| **Practice** | Choose what to practise | Each set with its size, how many mistakes wait in it and the attempt not finished | Continue, or start in order, at random or on mistakes |
| **An attempt** | Answer, and learn from the answer | The question they are at, which they have answered, and what they may see of the key | Answer, go to any question, stop when they like |
| **Exams** | See what to take, and how the last went | Each exam's time, size and pass mark, and their newest attempt | Take it, or go on with one under way |
| **A review** of an attempt | See what to work on | Score, then the questions with their verdicts | Practise the mistakes, open the lecture |
| **Mistakes** in a learning | Put right what went wrong | Each open mistake with the lecture it is from and their answer | Practise them all, open the lecture |
| **Records** | Look back | Their attempts, last changed first, also those whose source has closed | Open one that still opens |
| **Collections** | Find what they work on | Each collection's state, and how many reviews wait in it | Open, create |
| **A collection** | See what needs work | State, how many learn here, reviews waiting, a count for each tab, and the open tab's first page | Add content, open it to learners, give access |
| **A learning's editor** | Prepare lectures, alone or with the assistant | The syllabus. Each lecture has its state, page count, and who changed it last and through which agent | Order, add, publish several changes at once |
| **A lecture's editor** | Get one lecture right | The draft, what the checks found, and how much narration is missing | Edit, check, narrate, submit or publish |
| **A review** | Decide on what was sent | The version sent, the author's note, and what changed since it was last published or sent back | Publish exactly that version, or send it back with a note |
| **Who has access** | Let the right people in | Everyone with a role here, where it was given and when it ends, and the roles this person may give here | Give, change the end, remove |
| **People** | Find someone | Name, status and groups | Invite, open |
| **A person** | Understand and help one person | What may be done to them now, what they can reach and why, their groups, storage used and allowed, their agents | Give roles, add to groups, change quotas, help them sign in, disconnect an agent, suspend |
| **A group** | Run a class or a team | Members, the group's roles, its quotas | Add and remove members, give roles |
| **Everyone**, first among the groups | Decide what comes with belonging here | The roles everyone holds, in a new organization *Preview visitor* across all of it | Give learner roles, take them away |
| **Roles** | Decide what people may do | Every role, what it allows, and how often it is given | Make one, start from a built-in one, change or delete their own |
| **Settings** | Set the organization up | Every section, of which they see those they may change, each with how it stands now | Save one section. One that someone else changed meanwhile keeps what they typed, and says so |
| **Platform** | Run the installation | Organizations with their state, owners and use | Create, suspend, invite an owner |

The clickable screens for six of these were drawn first, and the counts, reasons and choices above come from them.

## Rules for the API

1. **One page, one read.** What a page shows as it opens comes in one answer. Requests cost money and a page that fills in piece by piece is slow to use.
2. **Every record says what this person may do with it** (`can`). A button that would be refused is not shown. A list of choices, such as the roles one may give, holds only what will be accepted.
3. **One word for state,** decided by the Worker: `draft`, `submitted`, `published`, `changed` (published, with a newer draft) or `archived`. A page never compares revisions to find it.
4. **Publishing is one thing.** `PUT …/publication` makes the draft at `revision` what learners see, and `DELETE …/publication` withdraws it, for every kind of content. A learning takes a list, so its details, modules, lectures and guide go live together or not at all.
5. **One shape for lists:** `{ items, nextCursor }`.
6. **A save answers the record as the page shows it.** A save that comes too late answers `409` with `current`, the record as it is now, so the page can show what changed and keep what the person typed.
7. **A refusal says what to fix.** `409 not_ready` lists each `problem` with the item, page or step it is about, so the page links to it. "Conflict" is only ever about someone else's change.
8. **Authored records say who changed them last** (`changed`: when, who, and the agent if one acted). It is read from the audit log, which already records it, so nothing is stored twice.
9. **Names, not only ids.** An answer names what it refers to when the person may see it.
10. **The same calls serve agents.** MCP tools are these calls under an agent's roles, not a second API.

```ts
export type ContentState = 'draft' | 'submitted' | 'published' | 'changed' | 'archived'
/** Who last changed a record, from the audit log; `agent` when one acted for them. */
export interface LastChange { at: number; by: { id: string; name: string } | null; agent: string | null }
export interface ItemPage<T> { items: T[]; nextCursor: string | null }

/** What every record staff write says of itself. */
export interface Authoring { state: ContentState; changed: LastChange | null; can: Permission[] }

/** `PUT …/learnings/:id/publication`: what goes live together. */
export interface LearningPublication { items: { kind: 'learning' | 'module' | 'lecture' | 'guide'; id: string; revision: number }[] }
/** Why something cannot go live, and where to fix it. */
export interface Problem { code: string; item: { kind: ResourceKind; id: string; title: string }; page?: string; step?: string }
```

## Where the API stands

The calls of settings, people, groups, roles, collections, practice sets, exams, materials and learnings, for their authors and for those who study them, and of practice, exams and mistakes keep these rules. Types: [authored.ts](../../packages/shared/src/content/authored.ts), and the rows, conflicts and publications in [access/sql/authored.ts](../../workers/src/access/sql/authored.ts), [access/routes.ts](../../workers/src/access/routes.ts) and [publications.ts](../../workers/src/management/content/publications.ts).

| Error | Means | Carries |
| --- | --- | --- |
| `management_conflict` | Someone else changed it since the page read it | `current`: the record as it is now |
| `source_unavailable` | The save names something that is not there, or not theirs to use | |
| `not_ready` | The draft cannot go live yet | `problems` |

- **Publishing what is published already answers as if it had just been,** and so does withdrawing what is withdrawn. A repeated request is never an error.
- **A practice set is not withdrawn,** since attempts ask its releases. Its collection closes instead. A collection has no draft, so publishing it takes no revision.

- **Parts of a learning go live together or not at all** (`PUT …/authoring/learnings/:id/publication`). Only a lecture can be unready: without a lesson, or with narration missing.
- **A save checks only the sources it adds.** A reference that went out of date when its material was republished no longer blocks the author.
- **Home** (`GET …/home`) goes on at the lecture the learner was last in, the next one once they finished it, or the first one before they begin. It names the exam under way, exams not yet taken and where the latest mistakes are. Suggestions join it when boards move.
- **A lecture's picture is its own board** (`LecturePicture`): one page of its lesson and what the learner has on it, without a key. Home's answer holds the one they go on with. A path reads those of a module as they come near the window (`GET …/lecture-pictures?of=`), the one read a page adds after it opens, as an image would be.
- **Home is asked for with `today`,** when the learner's day began where they are, since only their browser knows. Their week counts lectures they were in and questions practised, from the attempts worked on since, so it needs no table of its own.
- **An attempt names what was answered wrongly** (`wrongPositions`), which in an exam is nothing until it is over.
- **A learning says what one can do in it** (`can`): open its editor, keep work of one's own, ask the assistant.
- **Every attempt starts the same way** (`PUT …/practice/attempts/:id`), from a set, a checkpoint, the mistakes of a learning or an exam. A set and a checkpoint need no version: the Worker knows it. An exam names the revision whose terms the learner read.
- **An attempt stays its learner's.** It goes to any question and ends when they say. Once its source closes it stays in their records, and opens again if the source does.
- **Practice, how someone did and their place in a lesson are closed to agents.**
- **What the checks find in a lesson is advice.** It never stops a publication.

## Where the pages stand

The address names the organization (`/#/o/<slug>/…`). [areas.ts](../../frontend/src/app/shell/areas.ts) lists each area's pages with the permissions that open them, and one gate ([pageAccess.ts](../../frontend/src/app/access/pageAccess.ts)) decides for all of them.

- **One frame holds every page** ([AreaLayout.vue](../../frontend/src/app/shell/AreaLayout.vue)): the sidebar, which folds to icons while a lesson or an attempt needs the room and is a sheet on phones, where the area's pages are also in the bar at the bottom, the last place of which opens the sheet when there are more than five. Ctrl or ⌘ with K goes to any page, learning or organization by name.
- **The organization is always named:** at the head of the sidebar or the header, with a menu for someone who belongs to several, in the browser's tab, and in an invitation before it is accepted. Where the sidebar is folded its initials stand for it.
- **Pages share their templates** ([frontend/AGENTS.md](../../frontend/AGENTS.md#building-a-page)): one header, three widths, one kind of list and one way to load or fail, so that a page only says what it holds.
- **A learning is a path** through its modules. A long one opens at the module the learner is in.
- **Practice is chosen, then checked,** so a slip of the finger is not an answer. The verdict says why, the focus moves on to the next question, and the last one leads to the results without asking.
- **Every attempt has one page,** whatever it asks from. An exam adds a clock and keeps its verdicts to itself.
- **The lesson has a surface of its own.** Boards will lie over it when they move, and the assistant stands beside it, so a lecture never waits for them.
- **Not there yet from the prototype:** a tile for every question met in a learning, and in Teach what waits for a review.
- **Teach** (`/teach`) lists the courses someone prepares. A course has its lectures, practice sets, exams, materials and details, each kind in a tab with its count. What is made by hand is made in its place: a material begins with its file, a practice set and an exam have an editor, a learning its syllabus, where several changes are published together.
- **A lecture's page shows its lesson and does not edit it.** Lessons are written by the assistant or a connected agent. The page has every step as a picture, what the checks found, the voice still missing, a preview, and *Ask about this* on each page.
- **Not there yet in Teach:** putting one's own picture, PDF page or animation into a lesson by hand, which only a connected agent can do now; and importing a lesson file.
- **Not there yet in Learn:** boards, and one's own materials. A private learning is made with the assistant, and its pages are those of Teach.

## How pages behave

**The rule for every page. Learn, people, groups, roles and settings keep it; it is the plan for the rest.** The first Learn pages were lists of links with a badge: correct, and saying almost nothing. These are the decisions that came from looking at products that do this well, tried out in a clickable prototype first.

| What others found | What we do |
| --- | --- |
| Learners asked whether they were doing it right, so [Duolingo](https://blog.duolingo.com/new-duolingo-home-screen-design) replaced a choice of skills with one path. [Khan Academy](https://blog.khanacademy.org/meet-the-new-khan-academy-classroom-experience/) replaced a list of assignments with a queue | Home puts what waits in one order. A learning is a path with the learner's place on it |
| In a [study of course dashboards](https://koreascience.kr/article/JAKO201919761178670.page), charts alone were not enough: people wanted to be told what to do | Every figure sits beside the action it calls for |
| [Linear](https://linear.app/now/behind-the-latest-design-refresh) dims what helps people find their way, so that the work stands out | Navigation is quiet, and colour means state or the one next action |
| [Stripe](https://docs.stripe.com/stripe-apps/patterns/full-page-apps) keeps the list in sight for a quick look, and gives a page to what has work of its own | A person, a group and a role open beside their list. A lecture and a practice set have a page |
| [Kowalski](https://github.com/emilkowalski/skills/blob/main/skills/emil-design-eng/SKILL.md): the more often something is used, the less it should move, and a key press not at all | Motion shows what changed, under 300 ms, and less for people who ask for less |

- **The board is the picture.** A lecture shows its own board wherever it is named: on Home where the learner stopped, on the path, in its editor and in a review.
- **Streaks are left out.** They work by fear of losing them. A week says what was done.
- **Steps are named** when a task has several: inviting (who, groups, link), publishing (choose, check, live).
- **A choice says what it does first.** The role about to be given lists what it allows; the changes about to go live list their problems.
- **Undo before asking.** What can be taken back happens at once, with Undo. What shuts someone out, or cannot be taken back, is asked about first.
- **What a page shows of learners to staff is counted, never named.** How far people get in a lecture and which questions are missed need totals the Worker keeps as answers arrive, since counting them on each visit would read every record.

## On every page

- **States are designed, not left over:** loading, empty with its first action, refused, and changed by someone else meanwhile.
- **Phones first.** Areas and the organization fit in the header, lists become rows with their state below, and a table scrolls in its own box only when its columns cannot stack.
- **Agents are visible.** Work an agent did carries its name and whom it acted for, in the same colour everywhere.
- **Wording says what will happen:** "Publish 1 lecture", "Give Author", "Send back with the note".
