# Learning design

> **Planned change.** This document sets the direction for learning; the status below and §14 say which parts are built. The agreed [platform redesign](platform-redesign.md) will change how the tutor and learners share a board (§7): see [Learning with agents](platform/learning-with-agents.md). Nothing of it is built yet.

**Status: agreed direction (2026-12-11, revised 2026-12-12 and 2026-12-13); built through step 2 of §14, with steps 5 and 6, the first two parts of step 4 (the item model, one grading engine and the answers grant; one store of graded answers and the mistakes list), and the content-limits work recorded under §14.** It sets the direction; [saas.md](saas.md) and [glossary.md](glossary.md) describe what is built and are rewritten to it as steps land (§14 step 8). It is a breaking redesign: nothing old is migrated or kept compatible.

This document defines what TestReady is for a learner, the concepts that serve that, and how each part works. [authorization.md](authorization.md) still owns identity and permissions, and [DEPLOYMENT.md](../DEPLOYMENT.md) the operator steps.

**Teaching components, 18 December 2026.** The [board component design](board-components.md) covers the shared viewer host, timed figures, vector illustrations, controls and scenarios, and distinguishes the proposed work on richer models, authoring and delivery.

## 1. Objectives

1. **Learn any subject.** TestReady is a place to learn, in any field. An exam is one goal a course can have, not the premise of the product.
2. **Others create courses; TestReady presents them.** People and their AI agents write courses and their lessons. TestReady provides the format, the editor, the agent tools and the imports they write with, and presents what they make as well as it can. It does not generate courses itself.
3. **Learning happens on a board.** A lesson is a board that its author builds up step by step. The learner works on the same board, and so does the AI.
4. **The tutor teaches on the board.** Learners ask where they work. The tutor draws, plots, writes notes and can build a narrated explanation step by step. Learners decide which changes to keep.
5. **Active, not watched.** A lesson asks the learner to do something often: predict, answer, order, label, explain. It reacts to what they do with the author's own feedback, and the tutor is there for more.

## 2. What we drop

Each earlier constraint was a tradeoff that capped what the system could do.

| Earlier constraint | Now |
|---|---|
| A lecture is a slide deck of 9 fixed layouts with text budgets, played like a video | A lesson is a board of objects built in steps (§5) |
| The deck is one opaque item on an endless board, with the learner's layer above it | Lesson content, the learner's work and the tutor's drawings are objects on one board, addressed by id (§5) |
| The only interaction is a quiz slide drawing one question from a bank | Activities of many kinds, written in the lesson or drawn from banks, each with feedback per response (§6) |
| A learning uses only its own collection's materials and banks | A course uses any resource its author can read, pinned at a revision (§9) |
| One content language per site | A content language per course; an object can mark its own language, as language courses need (§9) |
| Agents draft but never publish | Publishing is a permission. An agent holds it when its person gives it a role with it (§10) |
| Practice and exams are frozen apart from learning, with separate records pages | One item and attempt model for activities, practice and exams; one progress view per course (§6, §12) |
| Separate tutors and histories for Search, Practice and Learning chats | One tutor, one conversation model, context from what is on screen (§7) |
| Two board engines: the lesson view and the learners' endless board, each with its own tools, notes and tutor code | One board: an endless surface with a full set of drawing tools, where a lesson's pages are frames (§5) |
| Boards, Mistake boards, study chats, own materials and records as separate places | A course has its lessons, practice, the learner's boards and progress, with a tutor that works on the board (§11) |
| Non-PDF documents become one section | Every document keeps its structure (headings, pages, timestamps) (§8) |
| "Learning", "lecture", "module" | "Course", "lesson", "unit": plainer words for a general learning site |

## 3. What still constrains us

These are requirements, not tradeoffs:

- **Platform.** Cloudflare Workers, D1, R2 and KV, billed per request: batch learner events, and avoid polling and repeated fetches.
- **Security.** Content written by people and agents is untrusted. It renders only through our own object kinds; Markdown goes through the sanitizer; authors cannot add raw HTML or script.
- **Licences.** No GPL or AGPL code in the browser bundle or the Worker, nor LGPL or other strong or network copyleft. Permissive licences are allowed, and MPL-2.0, whose file-level copyleft an unmodified dependency meets with its notice (`scripts/third-party-licenses.mjs`).
- **Privacy.** Learner data stays within its authorized scope. The rules in [authorization.md](authorization.md) and the retention controls stay.
- **Accessibility.** Lesson text, activities and controls are real HTML in reading order. Phones are a first-class screen.
- **Reuse.** We prefer what already works: Konva for interaction on the board, the tutor agent loop, attempts and grading, narration clips, stored objects, MCP and OAuth. We also prefer maintained libraries: markdown-it, KaTeX, Mermaid and perfect-freehand.

## 4. Concepts

| Concept | What it is |
|---|---|
| **Library** | An author's or a team's shelf of resources, shared with other authors. Learners never browse libraries. |
| **Material** | A resource that is a document or media file: PDF, DOCX, Markdown, web page, audio or video. It keeps its original and a structured text of sections, pages and timestamps. |
| **Item bank** | A resource holding activities (questions), versioned by release. |
| **Course** | What a learner takes: a description, a content language, an optional goal (such as an exam), an outline of units and lessons, practice sets and exams, and an audience. |
| **Unit** | A group of lessons in a course outline, two levels deep. |
| **Board** | An endless surface that people and the tutor draw on with the same tools. Every lesson is shown on one, and a learner can also start blank boards of their own. |
| **Page** | A board-sized frame on a board. A lesson is a row of pages, each built up by its own steps, the way a teacher fills one blackboard and moves to the next. |
| **Lesson** | The authored part of a board: its pages, the objects placed on them, the steps that build them, narration and activities. |
| **Object** | Anything on a board, with a stable id and a kind: text, a drawing, an image, a page of a material, an activity, a stroke. One model for every board (§5.3): it sits on a lesson page or on the board layer. |
| **Step** | One move of the author on a page: operations on that page's objects, with the narration said meanwhile. |
| **Question stop** | A step that asks an activity of its page (its `ask`) and waits until the learner answers it correctly. |
| **Learner layer** | Everything the learner adds to a lesson's board: objects on the board layer (ink, highlighter, notes, shapes, text, images) drawn over and around its pages, and the tutor's drawings they keep. |
| **Mistake** | An item whose latest graded answer by the learner, in any attempt, is wrong. It is open until a later right answer closes it. |
| **Mistake board** | A board made from the learner's open mistakes: a row of notes per item, with the question and the learner's answer; keys stay off boards. |
| **Tutor** | The AI that teaches with the board's tools. It sees the learner's selection, the board and the part in view. |
| **Attempt** | A run of items, each graded answer stored with it: a lesson's question stops at one published revision, a practice set, a learning's mistakes, or a timed exam. |

## 5. The board

One board serves every learning surface. It follows tldraw's design (an endless canvas, a full set of tools, frames for pages, a presentation view that moves from frame to frame), built on our own stage (HTML and SVG under one camera, with Konva for interaction), because tldraw's SDK needs a paid licence key in production.

### 5.1 The board and its tools

- **An endless surface** with pan, pinch and wheel zoom, and zoom to fit.
- **Tools**, the same for learners, authors and the tutor:
  - select (one object or a box), move, resize
  - hand (pan)
  - pen and highlighter (smoothed with perfect-freehand), eraser
  - text, sticky note
  - rectangle, ellipse, line, arrow
  - image
- The editor adds the author's tools: frames (pages), regions and steps (§10).
- **Undo and redo** for everything a person does on the board.
- Who can change what follows from the board's owner (§5.5): a learner never moves or edits an author's objects, only adds their own around and over them.

### 5.2 Pages

- A page is a frame on the board with a fixed logical size (16:10), divided into **regions**: a figure region, a notes column, a full-width band, and so on.
  - Objects inside a **figure** region have positions relative to that region, so a diagram stays exact.
  - Objects inside a **flow** region stack in order with even spacing, and their authors give no coordinates.
- A lesson's pages sit in a row on its board. Ids are unique in the whole lesson, because steps, narration and the learner's questions to the tutor name objects by id.
- **Checks.** The shared checks report what the lesson file itself decides, such as overlapping objects in a figure; authors and agents get them as validation results with ids (§10). How much text fits depends on the rendered page, so only the editor, which renders it, marks text that overflows its box.
- **Nothing leaves its page.** On a 16:10 page a flow region, and the box of an object in a figure, scroll what outgrows them (a question's feedback, long words) instead of spilling over the page's edge or under the player; what a step adds and what an answer adds come into view there, and the wheel scrolls them on the board. The lesson's subtitles keep a band of fixed height above the player's controls, which the board fits pages above, so they never cover the page.

### 5.3 Objects

Every board has one object model, `boardObject(placement)` in [board-object-schema.ts](../packages/shared/src/board/board-object-schema.ts) (its vocabulary in [board-object.ts](../packages/shared/src/board/board-object.ts)): a union by `kind`, one name per kind, in six families.

| Family | Kinds | Rendered by |
|---|---|---|
| Content | heading, text, label, callout, note | `BoardObjectView`: HTML |
| Drawing | rectangle, ellipse, line, arrow, path, stroke (pen or highlighter) | `BoardShape`: SVG at its box's real size |
| Media | image, animation (a Lottie file, on lesson pages), document (a viewer of a material's document) | HTML: the image, the animation drawn by lottie-web, and the board's document viewer |
| Figure | plot (functions of x and point sets on axes), illustration (named SVG parts), model (named 3D parts, [design](lesson-3d.md)) | `BoardPlot` uses function-plot, `BoardIllustration` renders validated SVG nodes and `BoardModel` draws on a canvas |
| Activity | question (one item of §6), control, scenario | `BoardQuestion` and `BoardControl` in HTML. `LessonGrip` is where a learner takes hold of what a control moves |
| Lesson | lesson (a page the tutor taught: one page of the lesson format) | `BoardTaughtPage`: the page with the lesson player |

- **Every object** has an `id` and a `kind`, and may have `lang` (when it differs from the content's) and `alt` text; and `cites`: up to `boardObjectLimits.cites` sections it draws on, on the one `materialReference` schema (§8). A lesson's save checks that each is a section of a published material of the learning's collection, and readers open them through the one citation route. Text, callout and note words are Markdown; a heading's are inline Markdown (math included); labels are plain.
- **Placement** says where an object sits:
  - `page`: on a lesson page, in one of its regions (`region`). In a figure region its `box` (`x`, `y`, `width`, `height`) is in percent of the region; in a flow region it has no box. Its id is the author's name for it.
  - `board`: on the board layer, at its `box` in board units, with a UUID. Learners' items, the tutor's drawings and the items of a learner's own board sit here.
- **Where each kind may sit** (`boardComponents`): heading, callout, readout, path, illustration, model, animation, control, scenario and question only on pages; note, stroke, document and lesson only on the board layer; every other kind on both. On a page, drawings, illustrations, models and plots sit in figure regions.
- **Drawings** draw inside their box. Points of a line, arrow or stroke are x, y pairs in percent of the box; a path's `d` is in the box's own 0–100 coordinates. Resizing an object changes its box alone.
- **One palette** (`boardColors`): ink, yellow, green, blue, red and violet. Each names one theme token (ink `--board-foreground`, yellow `--board-accent`, the others `--board-<name>`). A lesson page is a chalkboard and the plain board is paper; each surface gives every token its own shade, so a colour reads on either.
- **Images** name their stored file by `media` in both placements, and a lesson's **animations** (Lottie) theirs on pages. The place decides the store: a lesson's files are its lecture's (`lecture_media`, each for the kind of object that shows it), a board's images are the board's (`board_images`).
- **Plots** ([plot.ts](../packages/shared/src/board/plot.ts), expressions in [plot-expression.ts](../packages/shared/src/board/plot-expression.ts), which only what validates or draws objects imports, so mathjs stays out of every other page's script) show the range `x` (and `y`, or else the range their graphs cover) with optional axis labels and grid, and up to `plotLimits.graphs` graphs: a function `fn` of `x` or a point set (`points`, joined or not), each in a palette colour. An expression is arithmetic of `x`: numbers, `pi`, `e`, `+ - * / ^`, brackets and a fixed list of functions, read by mathjs and checked node by node, so the Worker refuses anything else in a lesson file or a tutor drawing. The browser draws a plot with function-plot from the closures mathjs compiles; mathjs compiles without `eval` and function-plot never sees the text, so plots run under the site's script policy, which forbids `unsafe-eval`. (function-plot compiles text expressions with `new Function`, and JSXGraph's JessieCode uses `eval`; both were ruled out for parsing.)
- **A taught page** (kind `lesson`) holds one page of the lesson format (§5.2, §5.4) with its language and macros, checked as a lesson's page is, but with no questions, stored images, animations, illustrations or models. On the board it is a frame with the lesson player docked under it; a proposed page starts at its first step. Keeping preserves a step the learner played. A kept page reopens complete and can play again from any step.
- An excerpt of a material is a text object that cites its section, not a kind of its own: the document viewer's **Add an excerpt** puts one beside the viewer.

**Math is TeX, typeset by KaTeX** (with `mhchem` for chemistry) wherever Markdown appears. A lesson may define `macros`, one preamble of commands for all its formulas. An author tags a term of a formula as `\htmlData{part=name}{…}` so a step can point at that term; formulas trust no other HTML.

### 5.4 Steps

- Each page has its own steps. A step works only on its page's objects, through operations applied in order:
  - `add`: draw, write or reveal an object
  - `emphasize`: underline, circle or highlight an object, or with `part` one of its named parts: a formula's tagged term, an illustration's element or an image's part
  - `erase`
- **Cues.** Optional `cues` drive figure tracks, controller values and permitted scenario transitions after the step's operations. [Lesson scene](../packages/shared/src/lesson/lesson-scene.ts) reconstructs object and part poses at any reachable step and fraction. The [clock](../frontend/src/lesson/player/useStepClock.ts) follows the active recording or silent reading time. Pause retains the local offset, Replay starts again and seeking shows the settled pose. Cues and operations happen at a share of the step or as the narration says a phrase ([Timing a lesson](lesson-timing.md)).
- **Narration.** A step's narration is text of any length, synthesized once, in clips split between sentences, as the author prepares it before publishing (each named by the SHA-256 of the speech provider, model and voice, the lesson's language, the clip's text and the voice's pace when it is not its own) and shown as a caption. Where its words are written otherwise than they are said (a rule number the voice says in words, a formula read aloud), the step also carries a `caption`: captions and the tutor read it, the voice says the narration (`stepWords`).
- **Question stop.** A step that asks a question of its page (`ask`), which must be answered correctly before the lesson goes on. The learner answers through the Worker (`POST …/lectures/:id/answers`, one request per answer), which grades the answer with the one grading engine (§6) and records it, misses included, as an answer of the learner's lesson attempt (§6). Each answer shows the author's feedback for it (the chosen options' feedback, the tutor's judgement of a written answer and, once right, the explanation), with a hint when the author gave one. That feedback is lesson content the learner studies, not an answer key, so it needs no `practice.answers`; learners get the lesson's questions without their keys (`learnerLesson`), and the authors' preview checks answers against the draft with the same scoring, recording nothing.

### 5.5 Lesson mode and board mode

A lesson's board has two ways of being looked at; the learner switches freely.

- **Lesson mode** (the presentation view). The camera fits the current page, with its title; earlier pages stay on the board as they were left, far enough away that a fitted page stands alone.
  - **The learner leads:** Next (or →) puts one step on the board and says it; Previous (or ←) takes it back; Play goes on by itself, step after step.
  - The timeline shows the step on the current page ("3/5") and scrubs to any step the learner can reach; each page carries its number above its frame. It does not list pages as buttons, so it works for a lesson of any length. Its caption keeps a fixed height, so the board does not resize from step to step.
  - Every way forward stops at an unanswered question stop, which says so on the question itself; answering it goes on. A question the lesson has passed shows only the learner's right answer.
  - Scrubbing back un-builds the lesson. The learner layer stays as the learner left it.
  - Speed, captions, replay of the current step, and resume at the learner's last step: the learner's position (the steps on their board) is saved shortly after each move and when they leave (a `keepalive` request that outlives the page), at the published revision they read (`lecture_progress`, `PUT …/lectures/:id/progress`), and the lecture opens there, with the question stops their recorded correct answers at that revision answered; a new revision starts again from its first step.
- **Board mode.** The whole board: every page built so far, the learner's own work around and over it, and all the tools. This is the learner's notebook for the lesson.
- **On phones**, lesson mode shows the current page reflowed into one column of its regions in reading order (a figure region scales as a whole and can be zoomed), because a 16:10 page on a phone screen is too small to read. Board mode is the whole board, with pinch zoom.

### 5.6 The learner layer

- **What learners add:** anything the tools draw, as objects on the board layer (§5.3): ink and highlighter strokes, notes, text, shapes, arrows and images, at board coordinates over and around the lesson's pages. A stored item (`BoardItem`) is such an object, with the evidence the Worker keeps for a tutor item the learner kept.
- **Selection.** Any object, lesson or learner, can be selected. A selection is what the learner asks the tutor about or highlights.
- **One learner layer per learner and board, stored one way.** A learner's work on a lesson and a learner's own board are the same record: a board, the lesson's with its lesson under it. One store, one save (each save sends what changed over the revision the learner read; on a conflict the browser reads the layer again and merges), one set of item limits and image rules, one export. It is private to the learner and deleted with their account.
- **When the author changes the lesson,** the learner's items stay where they were drawn on the board.

### 5.7 Rendering

- One stage: an HTML layer under the camera, and a Konva layer over it, as [BoardStage.vue](../frontend/src/lesson/board/BoardStage.vue) does. Every board, a lesson's, a learner's own and the authors' preview, is one composition, [LearningBoard.vue](../frontend/src/features/learning/LearningBoard.vue), with the lesson as an optional layer.
- **Each kind has one renderer**, wherever it sits. Content and activity objects are one Vue component, [BoardObjectView](../frontend/src/lesson/objects/BoardObjectView.vue), on a lesson page and where a learner places one (a note or a text). Images are HTML images, and document viewers HTML viewers. Every drawing kind, freehand ink and the highlighter included (smoothed by perfect-freehand), is SVG at its box's real size (`BoardShape`), so strokes and arrowheads keep their proportions and stay crisp at any zoom, a figure lays out in its region, and a page reflows into the phone column. Text stays selectable, readable by screen readers and translatable by the browser.
- **Konva is the interaction layer:** hit areas for the board layer's objects, selection outlines, resize handles, the selection box and the eraser.
- **Page type** is KaTeX's own Computer Modern face, so a board's words and its formulas read as one hand. It is sized in percent of the page's width (container query units), so a page scales as one picture; text in a figure keeps its share of the figure when a phone stacks the page.

### 5.8 Teaching components

The board places, selects and measures each object. While a page control or scenario is visible, it can drive several properties of visible drawings, labels, plots, images and named illustration parts on its page. One source owns each property. A step can demonstrate the same actions the learner can take. Local experiments pause the lesson and stay in this playback session. They carry no credit and leave the saved lesson, learner board and progress unchanged.

**A page can work numbers out.** A control with a `range` stands for a quantity, and expressions name it by its id: a `readout` shows one, a control's `computed` list sets tracks by them, and a plot draws curves and a moving point by them. They are the plots' own safe arithmetic ([plot-expression.ts](../packages/shared/src/board/plot-expression.ts)), count toward the same limit of a save, and are worked out in the page's order, so none depends on itself. The page check refuses a name that is not there, or not on the board while it is used. **`drag` reads a binding backwards:** pulling the object, or a plot's point, sets the control that moves it, so there is one relation between the two. Whole objects can be pulled, not yet a part of an illustration. [Authoring examples](../GUIDE.md#animate-a-figure-or-let-the-learner-operate-it) show the file format.

Use the [board component design](board-components.md) for the interface, composition rules, playback, asset ownership and release checks. The same kind should work wherever its placement and permissions allow it. The board should never have to know which subject is being taught.

## 6. Activities, practice and exams

- **One item model,** shaped after QTI 3's interactions: a prompt, an interaction, the accepted responses, and feedback per response, with a hint. We render it with our own Vue components.
- **Interactions, all checked by code:**
  - choose one or several
  - order
  - match, or sort into groups
  - fill the gaps
  - a number, with units and tolerance
  - point at a spot on an image
  - short text against accepted answers
  - free text or a drawing, judged by the tutor against the author's rubric when a tutor is assigned, and self-checked against the model answer otherwise
- **Where activities live.** An activity can be written inside a lesson, or drawn from an item bank at a pinned release.
- **One attempt engine** (today's) runs every set of items, with a mode:
  - a lesson's activities, recorded as the learner meets them
  - practice in order, shuffled, or *my mistakes*
  - a timed exam, with sections drawn from banks and a timer kept by the Worker
- **Mistakes.** A learner's wrong answers, in lessons and in practice, are one list per course. It is data, not a page of its own: practising *my mistakes* runs it as an attempt, and a Mistake board lays it out when all rows fit one request, with the question and the learner's answer in each row and a retry of the mistakes still open.
- **Built so far.** The item model is `item` in [item.ts](../packages/shared/src/questions/item.ts): a `prompt`, an `interaction` named after QTI's (`choice` with `multiple` for choose one or several, true or false being a choice of two; `textEntry` with each blank's accepted answers; `extendedText` with the reference the tutor judges a written answer against), feedback per option, a `hint` and an `explanation`. Order, match and sort, a number with units and tolerance, and a point on an image join the `interaction` and `itemResponse` unions and `scoreResponse` when their UIs come. Every item is graded on the server by one engine (`gradeResponse` in `workers/src/catalog/questions/grading.ts`: `scoreResponse` for every interaction but a written answer, which the learner's assigned model judges), wherever it appears: practice sets, exams, lecture checkpoints and lessons' question stops. A learner gets an item's view (`itemView`) without its key; the key (the whole item: `catalog_answer_keys.item`, or a lesson's question object) is shown only with the learner permission `practice.answers` (*See answers and explanations*), through one SQL rule (`answerKeyFor` in `catalog/questions/attempts.ts`) every reader that shows a key uses: practice feedback and reopened attempts, exam results, the tutor's feedback on written answers, the mistakes list (a Mistake board holds no key), the tutor's mistakes tool for practice set questions (a lesson question's key never goes to the tutor, §7) and the Practice Tutor (whose operation also needs the grant). Without it an answer is only right or wrong. A lesson's own question stop is the exception the lesson makes: its author's feedback is part of what the learner studies (§5.4).
- **One store of graded answers** (built), after Moodle's question engine (one *usage* per context holding *slots*, each answer a graded *step*): every graded answer is an answer of an attempt (`attempts`, `attempt_items`, `attempt_answers`). A slot names its item by source: a practice set's question at a release, or a lesson's question stop at a published revision (lecture and object id). The key comes from `catalog_answer_keys` or from the published lesson. A learner's lesson at a published lecture revision is one attempt (mode `lesson`), its slots added as they meet its question stops; each distinct response is recorded once, misses included, up to `lessonAnswerLimits.perQuestion` (`answer_limit`), and a repeated response answers as recorded, with no regrade or AI call. Lesson progress derives from that attempt's answers. Practice, checkpoints and exams are attempts as before. The SQL they share lives in `workers/src/catalog/questions/attempts.ts`, below Learning and Practice, which keep their own routes and rules.
- **Mistakes** (built). An item's mistake is open while the learner's latest graded answer to it with a verdict they may see is wrong, in any attempt (a lesson, practice, a checkpoint, an exam once over, or practising mistakes); a later right answer closes it, and a later wrong one opens it again. An item is the same across releases and revisions: a practice set's question by its set and id, a lesson's question by its lecture and object id; a list shows each at the release or revision its scope uses. One SQL predicate (`openMistake`) decides it for every reader. The `openMistakes` projection in `catalog/questions/attempts.ts` lists questions, latest answers and eligible keys. A practice set's list is its latest release's questions (`mistakeCount`, the `mistakes` mode); a learning's list is its lectures' question stops and checkpoint questions, in syllabus order, at most `mistakeLimits.listed`, each with its lecture, shown on its Records page (`GET /learning/learnings/:id/mistakes`, `404` for a learning out of reach, in the same read). The tutor's mistakes tool (`review_my_mistakes`) reads the learner's open mistakes wherever they still reach the item through a collection's audience, the question stops of every lecture they read and the latest release of every practice set they practise, most recent first, at most `tutorLimits.mistakes`, each naming its lecture or practice set; the run checks that what it read is still open, unchanged and in reach before it releases the reply. *Practise my mistakes* runs a learning's list as one attempt (mode `mistakes`, `learning_id`) mixing lesson and practice set questions through the same commands and grading; a right answer there closes the mistake. A Mistake board (`PUT …/boards/:boardId/mistakes`) uses the same open-mistake predicate and reads the questions and responses in syllabus order, a page at a time. Each question's note names its lecture and the source label the browser sends in the learner's language. The Worker lays out one row per mistake and saves the whole board atomically if it fits the request's subrequest budget and the learner's quotas. If another page would exceed `pageLimits.mistakeBoardPages`, it returns `413 mistake_board_too_large` without creating the board, and the browser shows a translated message. It is the learner's own board, so mistakes closed later stay on it, and **Retry my mistakes** starts an attempt over the mistakes still open.

## 7. The tutor

### Asking on the board

The [board conversation](board-conversation.md) puts questions, replies and the work they discuss in reading order on the canvas. The input stays available for follow-ups.

A lecture, a personal board and a Mistake board share one [board](../frontend/src/features/learning/LearningBoard.vue) and [tutor input](../frontend/src/features/learning/conversations/BoardTutor.vue). Learners with access to the place, `learning.explain` and an available tutor model can ask there. Author previews stay read-only. The same model assignment, allowance and media permissions apply throughout.

- **Keep the work in view.** On wide screens the camera follows the conversation until the learner moves away. The input floats at the bottom and the camera reserves its measured height. Phones use the reading column with the input above the keyboard. Closing the conversation returns to the work.
- **Ask in context.** Focusing the input pauses playback. Asking about a selection or document page focuses that same input with the context visible. A learner can attach an image, speak when transcription is available, steer a running explanation or stop it.
- **Teach on the canvas.** A brief answer stays in the conversation. A local correction uses objects beside the work. A worked example with dependent steps calls for one fresh, replayable page on the learner layer. **New teaching page** requests that format for one turn. The Worker offers only reading and page creation among board tools for that turn and flags a reply that produced no page. [Teaching pages](tutor-pages.md) covers the research, decision rules and checks.
- **Place the page.** The browser suggests free positions near selected work, below the current lecture frame or in the learner's view. The Worker reserves the authored row, checks all readable saved items, then checks again when staging and keeping. A page occupies the whole proposal. **Back to previous view** restores the source view. On phones the same player can appear in a reading column. A question about a single selected, kept page carries the applied step. The Worker reconstructs its visible objects, marks and narration.
- **One conversation per thread.** Tutor history opens the transcript and conversation switcher for this place. Each turn shows its own drawing. **Ask about this step** works both before and after Keep. **Open board** locates the preview or the learner's current copy. Opening and closing history preserves the draft and thread.
- **One implementation.** Search, Practice and the learning overview present the full conversation in the dock. The board uses that same conversation state, input, reply renderer and turn API. The board lays out the transcript in its own coordinate system.

### Context and tools

- **What it sees** each turn:
  - the board state: the visible lesson objects and learner items, each with its id, kind, text and box in board units; the current step, selection and visible rectangle in board units. The browser lays the pages out, so it measures the boxes and sends them with the question; the server never works out a layout. Built: one payload (`tutorBoardState`: on a lecture the revision played, the step and one measured box per lesson object on the board; the selection) and one reader (`learning/tutor-kind.ts`), which takes the objects' words from the published lesson and the items from the stored board, never from the browser, and refuses boxes that do not match the objects the steps leave on the board.
  - the course's cited materials, through retrieval
  - the learner's open mistakes, when it reads them with `review_my_mistakes`

  The board state is data, not a screenshot. A snapshot image goes along only when ink matters.
- **What it does:**
  - cites the source sections it uses and keeps brief answers in the same sequence as drawn explanations
  - draws on the board with the board's own tools (shapes, arrows, notes, a small figure or an image) at board coordinates, as a proposal the learner keeps or discards. **Keep** applies the entire proposal, including notes, to the learner layer in one revision-guarded write. **Undo all** discards it. Lessons and the learner's own boards use this one path; nothing is anchored to lesson objects, because a lesson's pages keep a fixed layout on the board. On a lecture the proposal is staged on the learner's board for it, which the tutor's first image or proposal there makes (a proposal is one record on one board); each tool result reports collisions with the lesson's objects at their measured boxes as well as with the board's items.
  - **teaches a sequence on the board** by writing a short lesson page in the lesson format (§5): objects built up in steps, each step's narration spoken as it is drawn (synthesized on demand by the site's speech provider), played with the same player, so the learner can pause, step back, interrupt by asking or steering, and keep the page. It is validated like any lesson and kept like any proposal. Built: `teach_page` puts a `lesson` board item (§5.3) on the board, in the learner's language; a kept page lives on the board as that page, replayable, rather than as board items in its final state, because a flow region's layout is the browser's and the steps are the teaching. Its narration is spoken on demand through the one read-aloud route (`speech.use`); prepared narration clips are a lecture's stored, claimed files and do not fit a page that may never be kept.
  - plots: a function from an expression over a range, or a set of points, as a `plot` object drawn by a maintained plotting library (function-plot, from expressions mathjs reads; §5.3)
  - asks check questions in the conversation, through its skills (such as *quiz me*), rather than placing activities on the board
  - explains a wrong answer when asked
- **Help at a question stop.** The tutor should give a hint and leave the answer to the learner. Until a correct answer, the Worker sends the question prompt (`answered: false`) and only the reachable lesson text. It omits the choices in both the page text and the board objects. Once the learner succeeds, the tutor can discuss the choices, solution and explanation. The mistakes tool (§6) can show a missed lesson question and the learner's response. It never supplies the lesson key, even with `practice.answers`.
- **Kept from today:** steering, stop, run traces, the daily allowance, tutor skills, and the "Save my tutor conversations" preference. Every tutor conversation, Search's and Practice's too, takes a spoken question through one voice route when the site has transcription, and staff try a draft skill, a draft of the site's system prompt or a draft guide on the real tutor through one trial. Conversations already follow this model (`tutor_conversations`, `tutor_turns`; [saas.md](saas.md#tutor-and-layout-responsibilities)).

## 8. Materials

Built after how mature systems keep files: Canvas's one attachments table with a context (course or user), Moodle's file
store served only after its context's access check, and Zotero's original attachment with a full-text index beside it;
imports keep the structure of their source, as Notion's and Obsidian's do.

- **One store, two scopes** ([material.ts](../packages/shared/src/content/material.ts), `workers/src/catalog/materials/materials.ts`): `materials` holds a collection's materials, which staff edit as a draft and publish by revision, and a learner's own materials in a learning, private to them, added once with their one publication at revision 0. Every reader reads the publication through the same SQL; access is decided by scope (`materialAccess` in `platform/access-sql.ts`). One passage table and full-text index (`material_passages`, `material_search`) serve both, so the tutor searches a learning's cited sections and the learner's own materials in one query, and cites both the same way. Its originals are `material_files`, uploaded to their scope before the save that names them.
- **Ingesting.** The browser reads an upload into structured text (`ui/documents/documentText.ts`): a PDF's pages with their line and paragraph ends (pdf.js), pages without text recognized on the device when the person accepts (tesseract.js, `ui/documents/ocr.ts`, its worker, core and the content language's trained data served by the site); the headings of Markdown (markdown-it), HTML, Word (mammoth's HTML, with its equations read into LaTeX by dwml-ts), OpenDocument and EPUB (its spine in order, MathML read into LaTeX), with tables as Markdown tables and images noted by their alt text; a presentation's slides in the deck's order with their speaker notes (hidden slides named so); a workbook's or CSV file's rows in ranges under the header row; and plain text, JSON and XML in sections of whole paragraphs or records of about `materialSectionLimits.splitChars`; `outlineSections` turns every heading into a section named by its path, and a section longer than a save's batch is split at paragraph ends (`fittedSections`). Audio and video are decoded in the browser as a stream and encoded into Ogg Opus speech clips by mediabunny (`ui/audio/speech.ts`, each cut at its quietest moment within `materialTranscriptLimits`), which the Worker transcribes in rounds after the original is stored (`POST …/material-files/:key/transcript`), a section per clip starting at its moment; without transcription they are not offered, and the browser refuses one before sending it (the Worker refuses it too, `ai_unavailable`). The original is stored first (`PUT …/material-files/:key`, or past one request in R2 multipart parts, claimed for its scope through the stored-file protocol); the save then writes the details and the sections in batches (`material_sections`), the last completing the revision. Originals are served by one route after the access check (`GET /catalog/materials/:id/revisions/:revision/file`): a collection's `private, immutable`, a learner's own `private, no-store`; formats the browser does not show are downloaded, never shown as a page of the site.
- **On the board,** any material of the learning appears in the board's one document viewer: a paged original at its page (a PDF's page, a presentation's slide, drawn in the browser by `@jvmr/pptx-to-html` and sanitized; `pagedView`), audio and video in a player from a section's moment with its transcript, any other format a section at a time (`viewerPage`, `sectionAt`). **Add an excerpt** puts a text object beside the viewer citing the section. The learner can annotate it like any other object, and ask the tutor about the page in view when the conversation may cite it.
- **Citations.** Any object can cite sections (`cites`), and the tutor cites the sections it used. A citation is a reference (the material, its revision, the section and the place it was cited from, which decides access), not a link: opening it asks the one citation route (`POST /tools/citations`) for the section, which rechecks access for its place (a tutor conversation, a lecture's published lesson, or the learner's board) with one SQL rule (`citableMaterial`), and shows it in a side sheet beside the conversation and the board, with a link to the full material in the reader where the place has one.
- **The learner's own materials** stay private to them inside a learning. The tutor uses them for that learner only, and the account export carries them with their originals' details.

## 9. Courses, libraries and access

- **Libraries hold resources for authors.** A library has owners and editors. Authors can read the libraries shared with them.
- **A course pins what it uses.** It may use any resource its author can read, and it pins each at a revision or release. Publishing a course to its audience lets that audience read exactly what the course pins, and nothing else in the library.
- **The audience is set on the course:** everyone signed in, or chosen learner groups.
  - **Free preview:** chosen lessons for chosen groups, as today but per course.
- **Learners' own courses.** A learner with the create grant makes private courses from resources they can read, plus their own materials.
- **Content language is per course.** An object or a run of text can mark a different language, which lets a language course mix two. The interface languages stay as they are.
- Grants, groups, staff assignments and audit stay as in [authorization.md](authorization.md), renamed from collections to courses and libraries where it applies.

## 10. Creating content

TestReady's own product for authors is a set of interfaces:

1. **The lesson format.** A versioned JSON schema in `@testready/shared` (zod), documented for people and agents, with every limit named. Its objects are board objects in the page placement (§5.3).
2. **The editor.** It is the same board and the same tools, used by the lesson's author:
   - add pages as frames, and place objects in their regions
   - record each page's steps by acting them out (add, emphasize, erase) and type or record the narration
   - write activities and their feedback
   - switch to lesson mode to see it as a learner
3. **Agent tools (MCP).** Agents can:
   - create and edit courses, units, lessons, activities and materials through the same schema
   - get validation problems and what the lesson checks find, to fix them (built: `write_lesson` and `check_lesson`)
   - see a page of the lesson as learners do, step by step (built: `view_page`)
   - read the lesson back as its lesson file
4. **Imports.** Lesson files, practice-set files into banks, and documents into materials.
5. **Publishing** checks the lesson and that its narration is prepared, and publishes the revision with its pages. In an organization a connected agent publishes when its roles and its person's allow it ([agents](platform/agents.md)); its tool for that is planned.

Validation runs in one place, the shared schema plus the lesson checks (`lesson-checks.ts`), which are advice. Every object validates through `boardObject`; each container adds its own rules: `lessonDocument` its pages, regions and steps (drawings only in figure regions, words on every object, alt text or a `decorative` mark on every image, each object within its kind's own bounds), and a board save (`boardChangesFields`) each item once. The editor, MCP `write_lesson`, imports, board saves and the tutor's board tools all call it, so every route to a board meets the same rules.

**Proposed editor workflow.** Authors [compose and rehearse on the board](board-components.md#authoring-and-reuse). A person can record an interaction against narration, inspect its effects in linked views and save the sequence as lesson data. An agent can write the same sequence through the lesson schema. The authoring inspector, learner controls and tutor each offer the actions appropriate to that use.

## 11. Pages

- **Home:** the learner's courses, with **Continue** at the step they left.
- **Course:**
  - **Outline:** units and lessons, with progress per lesson: on the course's front page a table of every lesson, numbered in
    order under its unit and paged, opening on the page of the next lesson to study; the
    sidebar lists the same outline. A lesson the learner can open starts from its row; a paid one shows the collection's
    note (`PaidContent`); one announced but not yet published shows as coming soon and does not open. An author announces
    a lesson in its details (`LectureInput.announced`, staff learnings only), and learners who see its unit then find its
    title in the outline (`LearningOverview.upcoming`, `announcedLecture` in `platform/learning-visibility.ts`).
  - **Practice:** sets and exams
  - **My boards:** blank boards and Mistake boards, on the same board as lessons
  - **Progress**
  - the tutor on the board and on the course overview
- **Lesson:** the lesson's board, in lesson or board mode (§5.5), with one toolbar, timeline, tutor input and outline drawer. Tutor history opens on the board or in its reading column (§7).
- **Manager workspace:** libraries, courses (with the editor), item banks, people and groups, AI, data and privacy, site settings.
- **Settings:** unchanged.

## 12. Progress and records

- **Where the learner is.** Each learner's position in each lesson (the steps on their board and the questions they answered) is saved for them, so a lesson resumes where they left it.
- **Progress** comes from that position and from attempts:
  - lessons completed (reached the end, which needs every question stop answered)
  - activity results
  - practice and exam history
  - the mistakes still open

  One page per course shows it (today a learning's **Records**: its open mistakes and checkpoint results). Progress is never a claim of mastery.
- **The learner's own copy.** One export downloads every record the learner keeps, page by page: their own courses, boards, materials and positions, their attempts and answers, the feedback they sent on lectures, and every tutor conversation with its questions, saved steers and replies that pass the live conversation read's access and evidence checks.

## 13. Data, in outline

Every table below exists in `workers/schema.sql`; the planned concepts (libraries, courses, units and library membership) have no tables yet. Where a row says course or lesson, the columns are a learning's (`learning_id`) and a lecture's (`lecture_id`).

| Table | Holds |
|---|---|
| `collections`, `collection_groups`, `collection_preview_groups`, `collection_preview_items` | the content pools, who reads each, and its free preview |
| `materials`, `material_sections`, `material_files`, `material_passages`, `material_search` | one store of documents and media for both scopes, a collection's (draft and publication) and a learner's own in a learning (its publication at revision 0): each material's details by revision, its sections one row each (with their text's format, Markdown or plain), the originals in R2 with their scope, and one passage table and full-text index |
| `practice_set_drafts`, `practice_set_questions`, `catalog_releases`, `catalog_questions`, `catalog_answer_keys`, `question_images`, `collection_exams` | practice sets by release, their questions with the keys kept apart, and exams |
| `learnings`, `learning_modules`, `learning_lectures`, `lecture_pages`, `learning_guides` | a learning, its syllabus and tutor guide, each with a draft and a publication; a lecture's snapshot holds its lesson's header, and its pages (each with its regions, objects and steps) are rows of `lecture_pages` in the draft's or the publication's copy, read a page of pages at a time |
| `lecture_media`, `lecture_narration`, `stored_files`, `stored_file_uploads`, `stored_file_sweep` | a lesson's files (images and animations) and narration clips, claimed in the one stored-file table with their size (`rewritten_lectures` names the lectures whose clips the next sweep looks at); uploads in R2 multipart parts under way; and where the daily sweep stopped listing R2 |
| `site_limits`, `account_quotas`, `group_quotas` | the limits an owner sets (the largest upload, how much of a board the tutor reads) and the quotas of stored files and text in bytes, own learnings, boards per learning and the longest written answer: the site's defaults, an account's own and a learner group's |
| `lecture_progress` | where a learner is in a lecture's lesson at its published revision, and whether they completed it |
| `learning_boards` | a learner's boards in a learning, one store for every learner layer: its revision, and its items as rows of `board_items` (with the tutor items they kept, each with its evidence); a lesson's board names its lecture (`lecture_id`, one per learner and lecture, made by the learner's first change or the tutor's first image or proposal there), a learner's own board has a title and goal instead, and a Mistake board is marked (`mistakes`) |
| `board_images`, `tutor_proposals` | images on a board, and the tutor's proposals on it: one drawing per turn, actionable until kept or discarded, preserved for replay after Keep |
| `attempts`, `attempt_items`, `attempt_answers` | the one store of graded answers: every run of items (a lesson at a published revision, a practice set, a learning's mistakes, an exam), its slots naming their items by source, and each graded answer; lesson progress and the mistakes list derive from it |
| `tutor_conversations` | one conversation model for Search, Practice and lessons: a learner's conversation with its kind and place (the sign-in for Search, an answered question for Practice, the course and the lesson or the learner's own board for a lesson conversation; a lesson's board belongs to the lesson's conversations), and its title from the first question; a board's goal stays on the board, read as each question is asked; Search's alone expires |
| `tutor_turns` | one row per turn, keyed by the run that answered it: index, question, reply (naming its proposal, if any), the evidence, catalog searches and teaching (`lectureId`, `lectureRevision`, `guideRevision`) it rests on, checked by the kind's one SQL rule as the turn is recorded and read; replayed by submission id; it stays with its conversation, which lives until its learner deletes it (Search's alone expires), whatever the run's retention |
| `tutor_runs`, `active_tutor_runs`, `tutor_steers` | every run's trace and saved content (kept per the site's trace retention and the learner's preference), and the active run's controls, naming its conversation |

A new deployment starts from `schema.sql` with no data. The test fixture is a small course with lessons in three different fields.

## 14. Build sequence

The proposed [component work](board-components.md#delivery-and-verification) cuts across the editor, activities, tutor and materials. Establish the object and playback contracts as part of that work. Use existing objects and examples from several subjects to verify them.

1. **Lesson engine** (built). Pages with their own steps, the player with Previous/Next/Play and question stops, the learner layer of notes and ink, lesson files and `write_lesson`, and three sample lessons in different fields, checked in the browser on desktop and phone.
2. **The board** (built). The endless surface with the tools of §5.1, lesson mode and board mode, pages as frames, and the learner layer on it. Learners' own boards and Mistake boards are on it, and the separate lesson player is gone. A lesson's learner layer and a learner's own board are one store, `learning_boards`, with one access rule, one save, one set of image rules and one export (§5.6); kept tutor items are items of the board.
3. **The editor** on the same board: pages, objects and steps made with the tools, replacing lesson-file import as the main way people write lessons.
4. **Activities** with the item model and grading, inside lessons; then practice and exams on the same model. Built: one item model for practice sets, checkpoints, exams and lessons' question stops, one server grading engine, the `practice.answers` grant, one store of graded answers (lessons as attempts), and one mistakes list per learning and practice set, practised as an attempt and laid out on Mistake boards. Next: the other interactions.
5. **The tutor** (built): board state measured by the browser (one payload, the objects' words from the published lesson), drawing on a lecture's board through the boards' one proposal path with collisions against the lesson's objects, teaching on the board in lesson pages with spoken steps (`teach_page`, the `lesson` kind), the `plot` object kind (mathjs and function-plot), question stops withheld from the tutor until answered, lesson pages that contain what outgrows them, and the unified conversation.
6. **Materials** (built): one store for collections' and learners' own materials, structure for every format (pages, headings, slides, sheets, transcripts), originals kept for every format, audio and video transcribed, every material in the board's document viewer with excerpts, and citations on objects opened through the one citation route.
7. **Courses, libraries and access** with the new schema, pages and navigation.
8. **Docs:** the glossary, GUIDE.md, saas.md and source-map.md rewritten to this design, the old learning code removed, and every release check passing.

**Content limits.** A collection has no fixed number of materials. The size of an original, the size of one request and the total content a learner can keep are separate decisions.

- **Storage and requests.** Material sections, lesson pages, practice-set draft questions and board items each have their own rows. Editors save in batches and readers page through them. A long import or paste in the material editor splits at paragraph or line breaks where possible. The first part keeps the section id and each continuation gets a new one. All parts keep the locator, format, PDF page or recording position. The Worker accepts up to 16,000 characters of section text and 250 sections per batch (`materialSectionLimits`). An agent divides longer text before calling `write_material_sections`.
- **Collection links.** A material can name any distinct, readable practice sets that fit its details request (`requestBodyLimits.management`). Linking a bank leaves both collections' access rules in force. A learning or lecture still cites at most 300 sections (`learningLimits.references`). These references and the checkpoint question ids travel in one request. The limit applies to the selection, not the size of the source library.
- **Uploads.** Originals stream to R2 in one request with the SHA-256 the browser computed, or in multipart uploads above `materialFileLimits.partBytes`. Completion sends the part tags together under `materialFileLimits.completionBytes`. The browser decodes audio and video into speech clips for transcription in rounds when the site transcribes. Narration is prepared in rounds of `narrationLimits.clipsPerRequest` clips and publication requires every clip.
- **Owner settings.** Under **Site → Limits** the owner sets the largest upload, how much of a board the tutor reads and default learner quotas. An account override takes priority over its groups. Otherwise the lowest priority number among groups with quotas wins, with ties decided by group id (`platform/storage/quotas.ts`).
- **Other limits.** The product still bounds individual fields, syllabus size, exam draws and free preview selections. A lesson page has to fit one save, including the lesson's page order. Generate reads documents locally up to `documentReadBytes` and lets the user edit a longer text down to `learningToolLimits.sourceChars` before sending it. These are separate from importing a material.
- **Importers.** PDFs keep line breaks and offer on-device text recognition of scanned pages (tesseract.js); presentations keep deck order and speaker notes; Word keeps equations; long documents are split by their structure; every section records its text's format.
