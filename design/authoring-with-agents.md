# Preparing lectures with an agent

**Status: agreed direction, 23 December 2026. The guide, the checks, the storyboard and pictures for agents are built. Upload links and submitting are not.** [Content](models/content.md) and [Settings and files](models/settings-and-files.md) have its types and tables. It covers how a teacher and their agent prepare a lecture through MCP. It builds on [Creating content](learning.md#10-creating-content) and [Controlling the presentation](lesson-presentation.md).

A teacher describes a lecture to an agent such as Claude or Codex. The agent reads the materials, writes the lesson, checks it, shows it and submits it. This is how [givemotion](https://github.com/givemotion/givemotion) makes a video, with one difference: **we never render a video.** The lecture stays live, so learners can stop, answer, operate, draw and ask.

## Do we need their way of handling content?

**No. Our MCP tools and lesson format already handle it, and better for learning.** What we should copy is how the agent works: it reads guidance, checks, looks and corrects.

| Concern | givemotion | TestReady today | Decision |
| --- | --- | --- | --- |
| **Materials** | Files in a folder, read by the agent | Stored with access rules, split into sections, searched and cited (`read_material`, `read_sections`) | Keep ours. A lecture's claims stay linked to their sources |
| **Pictures and animation** | Any web code | Illustrations with named parts, images, Lottie, plots, tracks | Keep ours. The tutor can read every part, and a phone can lay it out |
| **Audio** | A file the author supplies | Made by the site from the narration text, once per clip (`prepare_narration`) | Keep ours, and add [word times](lesson-timing.md). Consider a teacher's own voice later |
| **Interactions** | None. A video only plays | Graded questions, controls, scenarios, the board and the tutor | Keep ours. This is the point of the product |
| **Guidance** | A short core text, and more to read when needed | `guide`, in topics | Built |
| **Checks** | About 60, each with a fix | Validation, and eight checks (`check_lesson`) | Built, more to come |
| **Looking at the result** | Sheets of frames | The storyboard, and `view_page` | Built |
| **Large files** | Local files | Images up to 1 MB and animations up to 0.4 MB, and no originals or audio | **Add** |
| **Handing it over** | A finished file | A draft that waits for someone to notice | **Add** |

A second format, with its own files, audio and interactions, would mean two players, two sets of checks and two things for the tutor to understand. Learners would get less from one of them.

## The workflow

```mermaid
flowchart TD
  T["Teacher asks for a lecture on<br/>series circuits, from chapter 3"] --> G[Agent reads the guide,<br/>the syllabus and the sources]
  G --> P[Agent proposes a plan:<br/>objectives, steps, questions]
  P -->|teacher agrees or changes it| W[Agent writes the lesson]
  W --> C{check_lesson}
  C -->|problems| W
  C -->|clean| N[Narration prepared,<br/>with word times]
  N --> S[Storyboard and preview<br/>open in the browser]
  S -->|teacher or agent asks<br/>for changes| W
  S -->|good| R[Submitted for review]
  R --> H[A person publishes]
  H --> L[Learners study it live]
  L -->|feedback on the lecture| T
```

**The teacher decides at three points:** the plan, the storyboard and publishing. Everything between is the agent's work.

## What to add

### 1. A guide the agent reads in parts (built)

`guide` returns one topic in full. For a lesson they are how to work and what makes one teach, how a page looks, the format, figures, motion, questions, and reviewing. How a page looks has the measures givemotion's guidance showed ours to lack: the board's colours, the sizes of words and lines, and how one drawing is built up part by part. Its example page is drawn as well as any page should be, because agents take their standard from it. The description of `write_lesson` says only what the tool does.

The core text holds the teaching rules, such as one new idea a step, ask before telling, and move only what changes meaning. An organization can add its own page, such as its terms or house style.

### 2. Checks that can be run at any time (built)

`check_lesson` returns every problem in the saved draft, by page, step and object, each with a suggested fix. It gives the [checks that need no drawn page](lesson-presentation.md#checks). `write_lesson` returns the same for the pages it saved.

### 3. A way to see the lesson (built)

| Who | How |
| --- | --- |
| **The teacher** | The [storyboard](lesson-presentation.md#the-storyboard) and the preview in the lecture editor |
| **Any agent, and our assistant** where its model reads pictures | `view_page` returns a picture of up to six frames of one page: each step as it ends, and one that moves something also halfway through |

The Worker cannot draw a page, so Cloudflare's Browser Run opens it and takes the picture. This replaces the `describe_step` planned before: a picture shows an agent what crowds, collides or is cut off, which a list of objects does not. The Workers Free plan allows 10 minutes of browser time a day and one picture every 10 seconds, enough for an agent working page by page. A deployment without the binding answers `lesson_view_unavailable`, and the checks still work. [Agents through MCP](saas.md#agents-through-mcp) says how the browser is let in.

**What it finds wrong it corrects in place** (`correct_page`): a piece of text, such as one line of a drawing, some fields of an object or step, or a part added or taken out. Sending a whole page again for one label costs as much as writing it, and other parts change on the way.

### 4. Upload links for large files

`request_upload` returns an address and a key for one file of a stated kind and size, valid once and for 15 minutes. The agent sends the file there directly, with the key in a header so that no log keeps it. The agent states the file's SHA-256 when it asks, and R2 verifies it. Permission is checked again when the file arrives. It covers a material's original, a large image or animation and, later, a recording. The [stored-file rules](saas.md) do not change: the file still has to be claimed by something that uses it.

### 5. Submitting

A lecture gains one state between draft and published: **submitted**. A teacher or their agent submits it with a note. Everyone who may publish in that collection sees it in a list, opens the storyboard, and publishes it or returns it with comments. Changing a submitted lecture takes it back to draft and closes the review.

- **A teacher who may publish** can skip this and publish directly.
- **An agent may submit, but never publish,** as today.

## Tried against givemotion

**25 December 2026.** Fresh agents each wrote one page on a subject of a givemotion demo, the proof of a² + b² = c² or the water cycle, with nothing but the guide and pictures of their page. In stills the pages came close to the demos, and unlike them they can be operated. This was one run of each, judged by eye, and movement was not compared.

- **Seeing the page matters.** An agent that could not see its page wrote a sound proof with words cut off and colours lost. The built-in assistant had no `view_page` then. It has now, but has not been tried this way with a real model.
- **Drawing guidance helps some subjects more.** With the topic on how a page looks, the proof's figure was larger and more solid. The water cycle was good with the guide as it was before, too.
- **What the format could not do,** in the agents' own reports: draw a line on in its own colour, move a part along a path, repeat a movement such as rain, set larger words beside a figure, and show an agent more than one moment within a step.

Two of these pages are in the [sample course](../workers/tests/fixtures/course-pack/learning.json).

## Who may prepare and upload lectures

**Only people with permission.** Creating a lecture, changing it, uploading files to it and submitting it all need `content.write` on that learning or collection. An agent needs it too, and so does the person it acts for. If either loses it, the next request is refused, including an upload already granted. A learner with `learning.create` can make lectures in private learnings of their own, which nobody else sees. There, `personal.manage` takes the place of `content.write`.

In the [new access model](platform/access.md) a teacher is an *Author* of a collection or of one learning. With *Publisher* as well, they need no reviewer. Submitting needs `content.write`. Publishing and returning need `content.publish`. The agent's connection is limited to drafts, as [Agent author](platform/access.md#agents).

## Later, if teachers ask for it

**Their own voice.** Not in the first version. A teacher could record each step instead of using the site's voice. Phrase timing would then need word times from a transcription service, or a teacher tapping along to mark the moments. We have not tested either.

**Their own code.** givemotion lets an author draw anything with web code. We could allow one such object on a page: an interactive scene in a locked frame, driven by the lesson's clock. In a browser test, a frame with the right restrictions could not read the page around it, cookies or storage, use the network, open windows or leave the page. We did not get as far as measuring whether a stuck scene freezes the lesson. It would still cost us a lot:

- the tutor and screen readers know only what the author describes
- it may not work on a phone
- every scene needs a careful review before it is published
- it changes the rule that authors [cannot add script](learning.md#3-what-still-constrains-us)

We would first extend our own objects, with [focus and readouts](lesson-presentation.md#3-point-at-one-thing-at-a-time). If teachers then still name real lessons they cannot build, we design scenes for those.

## Order of work

| Step | Delivers | Done when |
| --- | --- | --- |
| **1** | [Phrase timing](lesson-timing.md) | As its specification says |
| **2** (built, not yet tried on a real chapter) | `guide`, `check_lesson`, `view_page` and the storyboard | An agent given one chapter and one paragraph of instructions writes a lecture that passes every check, and a teacher needs only small corrections |
| **3** | `request_upload`, and submitting for review | A teacher prepares a lecture from a PDF with their agent, and another person publishes it, without leaving the agent except to look and publish |
