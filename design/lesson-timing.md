# Timing a lesson to its narration

**Status: built, 23 December 2026.** This is step 1 of [Controlling the presentation](lesson-presentation.md#order-of-work). [Lessons](models/lessons.md) has its types, functions and table.

A fraction of a step, such as 0.4, is a poor way to say when something happens. Nobody writing a lesson knows that number: they have not heard the audio yet, and an agent never hears it. So an author names the words instead: *show the current when the voice says "current flows".*

## What the test showed

We asked Fish Audio for speech with word times: 50 clips of 5 to 43 seconds, with two voices, two speeds, numbers, units and formulas. Most were in English and Mandarin, and the rest in the seven other languages TestReady offers. We compared the times with the real pauses in the audio, and with estimates.

| How a word's moment is found | English: typical, 9 in 10 within | Mandarin: typical, 9 in 10 within |
| --- | --- | --- |
| **Word times from the provider,** against real pauses | **0.04 s, 0.09 s** | **0.05 s, 0.09 s** |
| Estimate from its place in the text | 0.23 s, 0.52 s | 0.11 s, 0.39 s |
| The same, allowing for pauses at punctuation | 0.14 s, 0.42 s | 0.11 s, 0.32 s |
| The same fraction of the step, moved from one voice to another | 0.06 s, 0.13 s | 0.05 s, 0.19 s |

The table covers 28 clips whose text is written the way it is spoken. The others showed where the times fail:

- **Written shorthand breaks them.** For "E = mc²", "12.5%", "$1,250.99", "75°C", "90 km/h" and "1250", the voice says more than the text shows, and the times lose their place. Words that followed were off by up to about 1.5 seconds. Spelled out, "E equals m c squared", the same sentences were right again. Short whole numbers such as "12" caused no trouble.
- **Arabic does not work.** In all four clips several words shared one time. Japanese, Korean, Spanish, French, German and Russian were as good as English, with one clip each.
- **Otherwise the times can be used directly.** They stayed as close over a 43-second clip.
- **Estimates are not good enough to land on a word.**
- **Fractions survive a change of voice well.** That was not the problem we first assumed. The problem is writing them without hearing the audio, and keeping them right when the words change.
- **Times come per word in most languages, and per character in Mandarin.** All use the text as written, so finding a phrase needs no conversion.
- **Bad times can often be recognized.** A long gap between two words with only a space between them, or three words starting together, never occurred in a good clip. This caught 6 of the clips with faults, but not all, so it backs up the rules below and does not replace them.
- **Processing is small:** about 1.5 ms for a 43-second reply on this machine.

![Four phrases of one measured sentence: word times land on them, and estimates miss three by 0.2 to 0.4 seconds](figures/phrase-timing.svg)

**Limits of the test.** One provider and one model, short educational sentences, one clip each for six languages, and a pause-based check that only covers words after punctuation. We could not test word times from a transcription service, which needs paid credit.

## The format

A **moment** is a fraction of the step, or a phrase of its narration:

| Moment | Means |
| --- | --- |
| `0.4` | That share of the step |
| `{ "said": "current flows" }` | When the voice starts saying it |
| `{ "said": "current flows", "edge": "end" }` | When it has finished saying it |
| `{ "said": "the lamp", "nth": 2 }` | The second time it is said |

| Where | Takes |
| --- | --- |
| `at` of a cue | Any moment |
| `until` of a cue | Any moment. Left out after a phrase, it means the end of that phrase |
| `at` of an operation (`add`, `emphasize`, `erase`) | Any moment. Left out, it means the start of the step |

### In English

```json
{
  "id": "close-switch",
  "say": "Close the switch, and current flows through the lamp.",
  "ops": [
    { "op": "add", "id": "circuit" },
    { "op": "add", "id": "current", "at": { "said": "current flows" } },
    { "op": "emphasize", "id": "circuit", "part": "lamp", "mark": "circle", "at": { "said": "the lamp" } }
  ],
  "cues": [
    { "object": "circuit", "part": "blade", "track": "rotate", "from": -30, "to": 0, "at": { "said": "Close the switch" } }
  ]
}
```

Measured on the test clip: the switch closes from 0.00 to 0.80 s, the current appears at 1.28 s and the lamp is circled at 2.08 s.

### In Mandarin

```json
{
  "id": "close-switch",
  "say": "合上开关，电流就流过灯泡。",
  "ops": [
    { "op": "add", "id": "circuit" },
    { "op": "add", "id": "current", "at": { "said": "电流" } },
    { "op": "emphasize", "id": "circuit", "part": "lamp", "mark": "circle", "at": { "said": "灯泡" } }
  ],
  "cues": [
    { "object": "circuit", "part": "blade", "track": "rotate", "from": -30, "to": 0, "at": { "said": "合上开关" } }
  ]
}
```

Measured: 0.00 to 0.80 s, 1.04 s and 1.92 s.

### Rules when saving

| Rule | Error |
| --- | --- |
| The phrase is in `say`, exactly as written. `caption` is not searched | `phrase_missing`, or `phrase_near` with the closest text |
| A phrase that occurs more than once names which with `nth` | `phrase_repeated`, with the count |
| A phrase does not begin or end inside a word. Languages written without spaces are free of this | `phrase_missing` |
| A step without narration uses fractions only | `phrase_missing` |
| In a step that names phrases, `say` is written as it is spoken: no symbols such as = % $ ° or /, no decimals or clock times in digits, and no number of three digits or more, years included. `caption` carries the written form, which the learner reads | `say_not_spoken`, with the text to change |
| Operations are listed in the order they happen: those at the start first, then by moment. A cue ends after it begins | `moment_order` |
| A timed `erase` is for objects in figure regions. In a flow region, what is below would move up | `erase_in_flow` |
| An object erased in a step that uses moments is not added again in it | `object_readded` |
| A movement timed by phrases stays within one clip. This matters only in narration over 600 characters | `cue_across_clips` |
| An object is on the board before anything marks, moves or controls it | `moment_order` within a step |
| A step uses phrases or fractions, not both. `0` and `1`, its start and end, go with either | `moment_mixed` |
| Cues of one track do not overlap | `motion_interval`, by position in the text |

Everything is decided from the text alone, so a save gives the same answer with or without audio. Changing the narration so that a phrase disappears is refused, not silently mistimed.

## What the learner sees

| Action | Result |
| --- | --- |
| **Next** or **Play** | The step starts. Objects without a moment are there. The rest appear as they are named |
| **Pause** | Everything holds. Play continues from there |
| **Next** during a step | The step finishes at once, and the next begins. On a step that asks a question, and on the last step, *Next* stays available until everything is shown |
| **Previous**, the timeline, resuming | The step in its finished state |
| **Asking the tutor** | Playback pauses and the step is shown finished, so the learner and the tutor see the same board. Play goes on with the voice from where it was |
| **Reduced motion** | The step appears finished at once, with its narration |
| **No narration** on the site | The reading time stands in for the voice, and phrases are estimated |

- **Nothing jumps.** An object waiting for its moment already has its place on the page, invisible and hidden from screen readers. The browser can therefore measure the full page at any time, as the tutor's board state requires.
- **On a phone,** the page scrolls to an object when it appears, not when the step starts.
- **A question** can appear at a moment too. It can be answered as soon as it shows.
- **A movement has a minimum length** of 0.3 s, unless the next cue on the same track or the step's end comes first. Some words are given no length at all by the provider.
- **Progress, completion and grading do not change.** They count steps, never moments.

**Movement becomes gentle.** Position, rotation and scale start and stop smoothly. `trace`, `value` and `opacity` keep a steady speed. A cue can say `"ease": "steady"` or `"ease": "gentle"` to choose.

## How it works

```mermaid
sequenceDiagram
  participant W as Worker
  participant S as Speech provider
  participant R as R2
  participant D as D1
  participant B as Browser
  W->>S: One clip's text, asking for word times
  S-->>W: Audio and word times
  W->>W: Match each word to its place in the text
  W->>R: Store the audio, with its times as the object's metadata
  W->>D: Claim the clip and copy its times
  B->>W: Read a page of the lesson
  W->>D: Steps, and times of clips whose steps name phrases
  W-->>B: Steps, clips, and the phrases whose times are known
  B->>B: Estimate the rest, play, and compare<br/>the audio's position with each moment
```

### One position for every moment

Every moment becomes one number from 0 to 1 in its step. Each clip of a long narration counts as an equal part. A phrase whose time is known gets its position from the clip's seconds, and any other phrase gets an estimate. The player compares that number with how far the voice has come, and needs to know nothing else. Fish Audio's length for a clip and the browser's differ by less than 0.05 s, so nothing is lost.

### The times belong to the audio

Two syntheses of one text differ, so times are only right for the exact recording they came with. A clip can be stored by one request and claimed by another. The times therefore travel **in the stored object's metadata**, written in the same step as the audio. Whoever claims the clip copies them from there into D1.

Narration clips are at most **600 characters**. Longer narration is split between sentences. Two limits set this:

- **Processing.** The provider sends the audio as text, with every word so far repeated in each part. The Free plan allows 10 ms of processing for a request. Two minutes of Mandarin take about 4 ms, and three minutes took 8. One round therefore prepares up to 12 clips, but no more text than one full clip can hold (`narrationLimits.textBytes`). The [CPU test](../workers/tests/cpu-budget.test.ts) checks it.
- **Metadata.** R2 allows [8,192 bytes](https://developers.cloudflare.com/r2/platform/limits/) for each object. In a compact form the test clips took 1.7 bytes a character in English and 7.2 in Mandarin.

A clip keeps its name when only its times are new. A clip prepared before this change therefore has no times, and its phrases are estimated until its text changes.

### Where it lives

| Part | Does |
| --- | --- |
| [lesson-moments.ts](../packages/shared/src/lesson/lesson-moments.ts) | Finds a phrase, orders moments, reads word times and estimates. Used by the Worker, the browser and tests |
| [lesson-motion.ts](../packages/shared/src/lesson/lesson-motion.ts), [board-object-schema.ts](../packages/shared/src/board/board-object-schema.ts) | Moments on cues and operations, `ease`, and the rules above |
| [lesson-scene.ts](../packages/shared/src/lesson/lesson-scene.ts) | What a step has shown, marked and moved at a position |
| [hosted-ai.ts](../packages/shared/src/settings/hosted-ai.ts) | Each provider names the languages it times reliably (`wordTimes`). Fish Audio names all of ours but Arabic |
| [audio.ts](../workers/src/ai/media/audio.ts), [fish-audio.ts](../workers/src/ai/media/fish-audio.ts) | One interface for every speech provider. A request may ask for word times, and the answer has them or null |
| [narration-clips.ts](../workers/src/learning/lectures/narration-clips.ts), [lecture-narration.ts](../workers/src/learning/lectures/lecture-narration.ts) | Store and claim the times with the clip (`narration_times`), and give readers the start and end of each phrase a step names, not every word |
| [useLessonPlayback.ts](../frontend/src/lesson/player/useLessonPlayback.ts), [LessonPageView.vue](../frontend/src/lesson/player/LessonPageView.vue) | *Next* finishes an unfinished step, asking the tutor shows it finished, and objects wait invisibly in their places |
| [lesson-instructions.ts](../workers/src/teaching/lesson-instructions.ts) | How agents and the tutor name phrases |

### When there are no word times

This happens with OpenAI and Google speech, in Arabic, on a site without speech, and when a clip's times are missing or not trusted. The browser then estimates the moment from the phrase's place in the text, allowing for pauses, as a share of the clip. It needs no clip's length in advance, so this also works before narration is prepared and on pages the tutor teaches. The editor says so on its **Narration** card, because one reveal in ten may miss by 0.3 to 0.4 seconds or more. A site that wants exact timing uses Fish Audio for narration.

Pages the tutor teaches are spoken on demand, and use the estimate. The rules for narration apply to them too, so the tutor's instructions state them.

## Cost

- Fish Audio lists [one price per model](https://docs.fish.audio/developer-guide/models-pricing/pricing-and-rate-limits) and none for word times. We take the price to be the same, but its page does not say so.
- Its free model is offered "for testing, prototyping, and development". A site that teaches real learners should expect to use the paid one: $15 per million bytes, which is about $0.045 for 1,000 Chinese characters.

## How it is checked

1. The rules, the estimate and the order of moments have tests in [lessonMoments](../packages/shared/tests/lessonMoments.test.ts) and [lessonTiming](../packages/shared/tests/lessonTiming.test.ts), each error with its place.
2. [lecture-narration](../workers/tests/lecture-narration.test.ts) checks that two requests preparing one clip never leave it with the other's times, and that untrusted times are dropped.
3. [lessonPlayback](../frontend/tests/lessonPlayback.test.mjs) checks waiting, *Next*, asking the tutor and the estimate.
4. An English and a Mandarin lesson with a formula were narrated by Fish Audio and played in a browser on desktop and phone. This included pause, *Next*, *Previous*, reduced motion and asking the tutor.
