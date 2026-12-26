# Controlling the presentation of a lesson

**Status: research and proposal, 23 December 2026. Step 1, timing, is built, most of step 2, and of step 3 focus, readouts and dragging (25 December). The rest is not.** It extends the steps and cues in [Learning §5.4](learning.md#54-steps) and the plans in [Teaching components](board-components.md). It does not depend on the [platform redesign](platform-redesign.md).

Tools that let AI agents write videos as code have worked hard on one problem we share: making pictures, words and movement land together. We read the source of two of them, [givemotion](https://github.com/givemotion/givemotion) (version 0.1.9) and [showtime](https://github.com/FavioVazquez/showtime) (commit `2efdb11`), and looked at [OpenPresent](https://github.com/vamgan/openpresent) for its checks. We read the code and guides and did not run the tools.

**What we take from them:**

1. **Time visuals to words, not to fractions of a step.**
2. **Check every lesson automatically, and let the author see every step at once.**
3. **Point the learner's eye at one thing at a time.**

**What we leave:** code as content, and constant movement.

## How those tools work

```mermaid
flowchart LR
  B[Brief or script] --> V[Voice, with the<br/>time of each word]
  V --> C[HTML and code,<br/>timed to words]
  C --> K{Automatic<br/>check}
  K -->|problems| C
  K -->|clean| L[Contact sheet<br/>of frames]
  L --> R{Fresh reviewer}
  R -->|worst problems| C
  R -->|good| F[Video or<br/>web page]
```

| Idea | givemotion | showtime | TestReady today |
| --- | --- | --- | --- |
| A frame depends only on the time, never on what played before | Virtual clock over any web code | "Every frame is a pure function of `t`" | **Yes.** [lesson-scene.ts](../packages/shared/src/lesson/lesson-scene.ts) rebuilds any step at any moment |
| Visuals timed to spoken words | `@pricing` in any time field | Reveals read word times from the voice | **No.** Cues are fractions of a step |
| New voice or wording | Times follow the words | `retime --from-voice` | **Partly.** Fractions mostly survive a new voice, but not new words |
| Movement has a natural curve | Chosen by kind of move | House defaults | **No.** Cues move at constant speed |
| Automatic checks | About 60 named codes, each with a fix | Similar, and tests every state of an interactive figure | **Partly.** Eight checks of the lesson's data, each with a fix, and words cut off |
| Seeing the whole piece | Contact sheets and motion strips | Contact sheet, then a review pack | **Yes.** The storyboard, and pictures for agents |
| Stopping to ask | — | Questions tied to a line, with a reply for each choice | **Yes,** and answers are graded |
| Things the viewer can operate | — | Steps, knobs and readouts | **Yes.** Controls, scenarios, readouts, and things one drags |

## What we do not take

- **Code as content.** Their authors write HTML and JavaScript. Our lessons come from people and agents we cannot trust with script, the tutor must be able to read them, and a phone must be able to lay them out again. Lessons stay data. We take ideas, not runtimes. [Preparing lectures with an agent](authoring-with-agents.md) compares the two approaches in full.
- **Constant movement.** givemotion warns when little changes for 2.5 seconds, because a video viewer drifts away. A learner needs stillness to think. Studies of multimedia find that interesting but irrelevant extras reduce learning ([meta-analysis, 2020](https://www.researchgate.net/publication/339511797_Keep_it_Coherent_A_Meta-Analysis_of_the_Seductive_Details_Effect)), while pointing out what matters helps ([meta-analysis, 2018](https://www.researchgate.net/publication/321270303_A_meta-analysis_of_how_signaling_affects_learning_with_media)). Our rule: **something moves only when its meaning changes.**
- **A fixed running time.** A video plays through. Our learner steps, pauses, asks and goes back.
- **Their quality scores as evidence.** The comparisons they publish are run by the projects themselves, with AI models judging how videos look. They say nothing about learning.

## 1. Time visuals to words

Today a cue starts at a fraction of its step, such as 0.4, and everything a step adds appears at its start. Whoever writes the lesson has to guess the fraction before any audio exists. When the wording changes, the guess is wrong again.

**Proposal.** Anywhere a step names a moment, it can name a phrase of its narration: show the current when the voice says "current flows". The site asks its speech provider when each word is spoken, and the player follows those times. A phrase the narration does not contain is refused when the lesson is saved.

We tested this with Fish Audio. Its word times land within about 0.1 s in eight of our nine languages, as long as the narration is written the way it is spoken. Arabic is the exception. Estimating from the text alone does not. [Timing a lesson to its narration](lesson-timing.md) has the results, the format and the full design.

## 2. Check and see the whole lesson

### Checks

Each check has a name, a place and a suggested fix, so a person or an agent can act on it. **Errors** refuse the save. **Warnings** are advice and stop nothing.

| Check | Finds | Level | State |
| --- | --- | --- | --- |
| `phrase_missing`, `say_not_spoken` and the other [timing rules](lesson-timing.md#rules-when-saving) | A phrase the narration does not say, or shorthand that breaks its timing | Error | Built |
| `objects_overlap`, `regions_overlap` | Boxes that collide while both are on the board | Warning | Built |
| `object_unused` | An object no step adds | Warning | Built |
| `crowded_moment` | More than six objects with words appearing at one moment | Warning | Built |
| `still_narration` | A long narration during which nothing changes | Warning | Built |
| `text_brief` | Text erased sooner than it can be read, estimated from the narration's length | Warning | Built |
| `text_repeats_voice` | A paragraph on the page that says the narration word for word | Warning | Built |
| `answer_shown` | The page shows the right answer while it asks the question | Warning | Built |
| `state_overlap` | Objects collide at an end of a control or in a state of a scenario | Warning | Planned |
| Words cut off | A part of the page holds more than it shows | Red outline on the picture | Built |
| `text_small`, `contrast_low` | Text too small on a phone, or hard to see | Warning | Planned |

- Checks that need only the lesson's data are in [lesson-checks.ts](../packages/shared/src/lesson/lesson-checks.ts), so the editor, `write_lesson` and `check_lesson` all give the same answer.
- Checks that need the drawn page run where the page is drawn: the author's browser, or the one that takes an agent's picture.
- The numbers, such as six objects or the reading speed, are to be tuned on real lessons.

### The storyboard

**Built.** The lecture editor has a **Storyboard** beside the preview: every step of the lesson as it ends, in order, with its narration beneath and its problems on it. A step with movement also shows halfway through. **Open in the preview** plays from that step, with the questions before it answered.

A lesson can be rebuilt at any step, so the storyboard is the same page view drawn many times at a small size, each picture as it comes near the window.

A connected agent gets the same pictures from `view_page`. [Preparing lectures with an agent](authoring-with-agents.md#3-a-way-to-see-the-lesson-built) says how.

### One author, one fresh reviewer

givemotion reports that splitting a video's scenes among several agents cost more and that its judges preferred the version made by one. What did help was a separate reviewer who saw only the brief and the frames. That matches [our choice of one tutor](platform/learning-with-agents.md#one-tutor-several-skills). We recommend the same to people who write lessons with agents: one agent writes, and another that sees only the objectives and the storyboard reviews.

```mermaid
flowchart LR
  O[Objectives and sources] --> W[Write the lesson]
  W --> C{Checks}
  C -->|errors or warnings| W
  C -->|clean| N[Prepare narration]
  N --> S[Storyboard]
  S --> R{Fresh reviewer:<br/>is each step clear,<br/>and does it ask before it tells?}
  R -->|changes| W
  R -->|good| P[A person publishes]
```

## 3. Point at one thing at a time

**`focus` on a step (built).** A step names one or more objects, at a moment of its narration. Everything else on the page fades back until the next focus, an empty focus or the end of the step. It lasts no longer than its step, so that nobody has to remember to end it, and nothing new appears faded. On a phone, the page also scrolls to the focus. The page keeps its place on a wide screen: the camera belongs to the learner. A question the step asks stays in front, and once the learner moves something themself, the whole page does.

**Natural movement by default.** A cue that moves, turns or scales something starts and stops gently. A trace or a value keeps a steady speed, because there the speed can carry meaning. An author can choose `gentle` or `steady`, and nothing more elaborate.

**A `readout` object (built).** It shows a number with a label and unit, computed from the controls on the page by the same safe expressions that plots use. Turning a control then changes the picture and the number together. It joins the richer models planned in [Teaching components](board-components.md#what-an-author-can-build).

**Ask before telling.** showtime's guidance for questions is good teaching advice, and our question stops already support it. We add it to the instructions agents receive:

- Ask at the step the learner can almost take alone, and only then show it.
- Offer the right answer, the most common near miss and one other misunderstanding.
- Give every choice a reply that says why.
- Let nothing earlier give the answer away. The `answer_early` check looks for this.

## For the tutor

A [taught page](tutor-pages.md) uses the same lesson format, so it gains phrase timing, `focus` and gentle movement without separate work. Its speech is made on demand, so its phrase moments are estimated at first. The Worker's checks also run on a taught page before the learner sees it, and the tutor can correct what they find.

## Order of work

| Step | Delivers | Done when |
| --- | --- | --- |
| **1. Timing** | Phrase moments for cues and operations, word times stored with clips, gentle movement | In a lesson in English and one in Mandarin, reveals land on their words after a change of voice |
| **2. Seeing** (built, except the checks marked planned and the trial at right) | The checks and the storyboard | An agent fixes a deliberately flawed lesson from the warnings alone |
| **3. Focus** (built, but for the checks) | `focus`, `readout`, and checks over control and scenario states | Three sample lessons in different fields use them on desktop and phone |

Existing lessons are not preserved. The format can change wherever that makes it better, and lessons are written again.

## Not now

- **Exporting a lesson as a video or a single web page.** A lesson can already be drawn at any moment, so it is possible, and [Teaching components](board-components.md#assets-and-delivery) covers what it needs.
- **Links to a step, and repeating a stretch.** showtime's player has both. They are small and useful, and can follow once the timing work is done.
