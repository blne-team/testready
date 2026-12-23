# Lessons

**Status: design, not built.** Built first, on today's schema, before the platform phases. Part of the [models](README.md). Design: [Timing a lesson](../lesson-timing.md), [Presentation](../lesson-presentation.md), [Preparing lectures with an agent](../authoring-with-agents.md).

## Structure

```mermaid
classDiagram
  class LessonDocument {
    version
    lang
    macros
  }
  class LessonPage {
    id
  }
  class Region {
    id
    kind: figure or flow
    box
  }
  class BoardObject {
    id
    kind
    region
    box
  }
  class LessonStep {
    id
    say
    caption
    ask
  }
  class StepOperation {
    op: add, emphasize, erase
    id
    at: Moment
  }
  class MotionCue {
    object
    track
    from
    to
    at: Moment
    until: Moment
    ease
  }
  class Moment {
    <<union>>
    fraction
    said, nth, edge
  }
  LessonDocument "1" *-- "1..*" LessonPage
  LessonPage "1" *-- "1..*" Region
  LessonPage "1" *-- "*" BoardObject
  LessonPage "1" *-- "1..*" LessonStep
  LessonStep "1" *-- "*" StepOperation
  LessonStep "1" *-- "*" MotionCue
  StepOperation ..> Moment
  MotionCue ..> Moment
  BoardObject --> Region
```

Only `at` on operations, `ease`, and the phrase form of a moment are new.

## Types

```ts
import { z } from 'zod'

export const phrase = z.strictObject({
  said: z.string().trim().min(1).max(200),
  /** Which time it is said, from 1. Needed only when it is said more than once. */
  nth: z.number().int().min(1).max(50).optional(),
  edge: z.enum(['start', 'end']).optional(),
})
export const moment = z.union([z.number().min(0).max(1), phrase])
export type Phrase = z.infer<typeof phrase>
export type Moment = z.infer<typeof moment>
export const ease = z.enum(['gentle', 'steady'])

/** When one word of a clip is said: its place in the clip's text, and seconds from the clip's start. */
export interface WordTime { from: number; to: number; start: number; end: number }
/** A narration clip as the speech provider returned it. `words` is absent when it gave none that can be trusted. */
export interface SpokenClip { audio: Uint8Array; mediaType: string; words?: WordTime[] }

/** A place in a step's narration: which clip, and how far into it, in seconds when known and as a share of the clip when estimated. */
export type SpokenAt = { clip: number; seconds: number } | { clip: number; share: number }
export interface SpokenRange { start: SpokenAt; end: SpokenAt }
/** One phrase a step names, whose times are known. */
export interface TimedPhrase extends SpokenRange { said: string; nth: number }
/**
 * A step's narration as a player gets it: its clips in order, and the phrases whose times are known. The browser estimates
 * the others itself, as it does for pages without prepared clips, so nothing needs a clip's length in advance.
 */
export interface StepNarration { clips: string[]; phrases: TimedPhrase[] }

export type TimingProblem =
  | { code: 'phrase_missing'; said: string; closest: string | null }
  | { code: 'phrase_repeated'; said: string; times: number }
  | { code: 'say_not_spoken'; text: string }
  | { code: 'moment_order' | 'moment_mixed' | 'erase_in_flow' | 'object_readded' | 'cue_across_clips' }
export type LessonProblem = { page: string; step?: string; object?: string; level: 'error' | 'warning'; fix: string } & (TimingProblem
  | { code: 'objects_overlap' | 'regions_overlap' | 'step_crowded' | 'hold_short' | 'text_repeats_voice' | 'answer_early' }
  /** Found in the author's browser, which draws the page. */
  | { code: 'state_overlap' | 'text_cut' | 'text_small' | 'contrast_low' })
```

## The rules as functions

These live in `packages/shared/src/lesson-moments.ts`, with no clock, browser or database. A trial version passed 44 checks, on English, Mandarin, Japanese and Arabic text and on recordings from the speech test.

```ts
export interface LessonMoments {
  /** Where `phrase` stands in `say`, or what is wrong with it. */
  place(say: string, phrase: Phrase): { from: number; to: number } | TimingProblem
  /** What in `say` a voice would read differently from how it is written, or null. */
  notAsSpoken(say: string): string | null
  /** Every timing problem of one step, whose narration is said in `parts`. */
  problems(step: { say: string; ops: { op: string; id: string; at?: Moment; flow: boolean }[]; cues?: { at: Moment; until?: Moment }[] }, parts: string[]): TimingProblem[]
  /** The place of each provider word in the text, or null when the times cannot be trusted. */
  align(text: string, words: { text: string; start: number; end: number }[]): WordTime[] | null
  /** When a stretch of text is said: from its words' times, or estimated from its place in the text. */
  spoken(parts: string[], times: (WordTime[] | null)[], range: { from: number; to: number }): SpokenRange
}
```

| Rule | Exactly |
| --- | --- |
| **A phrase is found** | As written, after Unicode normalization (NFC), with case and punctuation as given |
| **At a word's edge** | It may not begin or end inside a run of letters or digits. Scripts written without spaces (Chinese, Japanese, Thai, Lao, Khmer, Burmese) are free of this |
| **One kind of moment in a step** | Phrases or fractions. `0` and `1`, the step's start and end, go with both |
| **Narration as it is spoken** | In a step that names phrases, `say` contains no Unicode symbol (category `S`, which holds `= + < > × ÷ √ $ € ° ^ ~`), none of `% ‰ / \\ & @ # *`, no `Ω` or `µ`, no superscript or subscript digit, no digits joined by `.`, `,` or `:`, and no number of three digits or more. `caption` has the written form |
| **Order** | Operations stand in the order they happen. `until` is after `at`. It may be left out only after a phrase's start, and then means that phrase's end |
| **One clip for a movement** | A cue timed by phrases begins and ends in the same clip. Only narration over 900 characters has more than one |
| **Erasing** | `at` on an `erase` only in a figure region, where nothing moves up to fill the gap |
| **Coming back** | In a step that uses moments, an object erased is not added again |
| **A fraction** | Each clip counts as an equal part of the step, as today |
| **Times are not trusted** | When more than half a second passes between two words with only a space between them, or three words in a row start together |

## Tables

One is added to today's schema:

```sql
CREATE TABLE narration_times (
  clip TEXT PRIMARY KEY REFERENCES stored_files(key) ON DELETE CASCADE,
  words TEXT NOT NULL
) STRICT;
```

`words` is the compact form stored with the audio: for each word, the characters since the last one, its length, the hundredths of a second since the last one started, and its duration, in base 36. Phase 1 adds the organization to its key.

## Classes

```mermaid
classDiagram
  class LessonMoments {
    <<pure>>
    +place(say, phrase)
    +problems(step)
    +align(text, words)
    +spoken(...)
  }
  class LessonScene {
    <<pure>>
    +at(step, clock) SceneFrame
  }
  class StepClock {
    +start(step)
    +pause()
    +passed(moment) boolean
  }
  class LessonPlayback {
    +next()
    +previous()
    +play()
    +seek(step)
    +answer(question, response)
  }
  class LessonChecks {
    <<pure>>
    +check(lesson) LessonProblem[]
  }
  class Storyboard {
    +frames(lesson)
  }
  class LectureNarration {
    +prepare(lecture)
    +narration(steps) StepNarration
  }
  class SpeechAdapter {
    <<interface>>
    wordTimes: languages
    +speechWithTimes(text, language)
  }
  LessonChecks ..> LessonMoments
  LessonScene ..> StepClock : asks what has passed
  LessonPlayback *-- StepClock
  LessonPlayback *-- LessonScene
  Storyboard ..> LessonScene
  LectureNarration ..> LessonMoments
  LectureNarration ..> SpeechAdapter
```

| Part | Where | Today |
| --- | --- | --- |
| `LessonMoments` | `packages/shared/src/lesson-moments.ts` | New |
| `LessonChecks` | `packages/shared/src/lesson-checks.ts` | `lessonLayoutWarnings` moves here |
| `LessonScene` | [lesson-scene.ts](../../packages/shared/src/lesson-scene.ts) | Also decides which objects have appeared |
| The board after some steps | `boardAfterSteps` in [lesson.ts](../../packages/shared/src/lesson.ts) | Still answers for finished steps only. `LessonScene` adds what has appeared so far |
| `StepClock`, `LessonPlayback` | [useStepClock.ts](../../frontend/src/features/learning/lesson/useStepClock.ts), [useLessonPlayback.ts](../../frontend/src/features/learning/lesson/useLessonPlayback.ts) | Knows the clip and second, not only a fraction |
| `Storyboard` | `frontend/src/features/learning/authoring/` | New |
| `LectureNarration` | [lecture-narration.ts](../../workers/src/learning/lecture-narration.ts) | Stores and reads word times |
| `SpeechAdapter` | [fish-audio.ts](../../workers/src/ai/fish-audio.ts) and the others | `wordTimes` names the languages a provider times reliably |

```ts
/** What the player asks of its clock. A step that is not playing is settled: every moment has passed. */
export interface StepClock {
  passed(at: SpokenAt | number): boolean
  /** How far a movement between two moments has come, from 0 to 1, eased. */
  progress(from: SpokenAt | number, to: SpokenAt | number, ease: 'gentle' | 'steady'): number
}
```
