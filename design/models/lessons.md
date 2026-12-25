# Lessons

**Status: timing is built, on today's schema. `LessonChecks` and `Storyboard` are not.** Part of the [models](README.md). Design: [Timing a lesson](../lesson-timing.md), [Presentation](../lesson-presentation.md), [Preparing lectures with an agent](../authoring-with-agents.md).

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
  nth: z.number().int().min(1).optional(),
  edge: z.enum(['start', 'end']).optional(),
})
export const moment = z.union([z.number().min(0).max(1), phrase])
export type Phrase = z.infer<typeof phrase>
export type Moment = z.infer<typeof moment>
export const ease = z.enum(['gentle', 'steady'])

/** A clip's word times: its length in seconds, and each word's place in its text with its time. */
export interface ClipTimes { seconds: number; words: { from: number; to: number; start: number; end: number }[] }
/** When a phrase of a step is said, as positions from 0 to 1 in the step. */
export interface TimedPhrase { said: string; nth: number; start: number; end: number }
/**
 * A step's narration as a player gets it: its clips in order, and the phrases whose times are known. The browser estimates
 * the others itself, as it does for pages without prepared clips, so nothing needs a clip's length in advance.
 */
export interface StepNarration { clips: string[]; phrases?: TimedPhrase[] }

export type TimingProblem =
  | { code: 'phrase_missing'; said: string }
  | { code: 'phrase_near'; said: string; closest: string }
  | { code: 'phrase_repeated'; said: string; times: number }
  | { code: 'say_not_spoken'; text: string }
  | { code: 'moment_order' | 'moment_mixed' | 'erase_in_flow' | 'object_readded' | 'cue_across_clips' }
export type LessonProblem = { page: string; step?: string; object?: string; level: 'error' | 'warning'; fix: string } & (TimingProblem
  | { code: 'objects_overlap' | 'regions_overlap' | 'step_crowded' | 'hold_short' | 'text_repeats_voice' | 'answer_early' }
  /** Found in the author's browser, which draws the page. */
  | { code: 'state_overlap' | 'text_cut' | 'text_small' | 'contrast_low' })
```

## The rules as functions

These live in [lesson-moments.ts](../../packages/shared/src/lesson/lesson-moments.ts), with no clock, browser or database:

| Function | Answers |
| --- | --- |
| `phrasePlace` | Where a phrase stands in the narration, or what is wrong with it |
| `unspokenText` | What a voice would read differently from how it is written |
| `inOneClip` | Whether one clip says a stretch of the narration |
| `clipTimes` | The place of each provider word in the text, or null when the times cannot be trusted |
| `timedPhrases` | When a step says each phrase it names, from its clips' word times |
| `momentPosition` | The position of any moment in its step: known, or estimated from its place in the text |

| Rule | Exactly |
| --- | --- |
| **A phrase is found** | As written, after Unicode normalization (NFC), with case and punctuation as given |
| **At a word's edge** | It may not begin or end inside a run of letters or digits. Scripts written without spaces (Chinese, Japanese, Thai, Lao, Khmer, Burmese) are free of this |
| **One kind of moment in a step** | Phrases or fractions. `0` and `1`, the step's start and end, go with both |
| **Narration as it is spoken** | In a step that names phrases, `say` contains no Unicode symbol (category `S`, which holds `= + < > × ÷ √ $ € ° ^ ~`), none of `% ‰ / \\ & @ # *`, no `Ω` or `µ`, no superscript or subscript digit, no digits joined by `.`, `,` or `:`, and no number of three digits or more. `caption` has the written form |
| **Order** | Operations stand in the order they happen. `until` is after `at`. It may be left out only after a phrase's start, and then means that phrase's end |
| **One clip for a movement** | A cue timed by phrases begins and ends in the same clip. Only narration over 600 characters has more than one |
| **Erasing** | `at` on an `erase` only in a figure region, where nothing moves up to fill the gap |
| **Coming back** | In a step that uses moments, an object erased is not added again |
| **A position** | From 0 to 1 in the step. Each clip counts as an equal part |
| **Times are not trusted** | When more than half a second passes between two words with only a space between them, or three words in a row start together |

## Tables

One, in [schema.sql](../../workers/schema.sql):

```sql
CREATE TABLE narration_times (
  clip TEXT PRIMARY KEY REFERENCES stored_files(key) ON DELETE CASCADE,
  words TEXT NOT NULL
) STRICT;
```

`words` is the compact form stored with the audio: for each word, the characters since the last one, its length, the hundredths of a second since the last one started, and its duration, in base 36, after the clip's length. Phase 1 adds the organization to its key.

## Classes

```mermaid
classDiagram
  class LessonMoments {
    <<pure>>
    +phrasePlace(say, phrase)
    +momentPosition(say, moment, timed)
    +timedPhrases(say, phrases, clips)
  }
  class LessonScene {
    <<pure>>
    +at(step, time, inputs) Frame
  }
  class Frame {
    +board
    +stage(count)
    +happened() number
    +unfinished() boolean
    +presentation(object, part)
  }
  class StepClock {
    +progress 0 to 1
    +start(step)
    +pause()
  }
  class LessonPlayback {
    +next()
    +previous()
    +play()
    +settle()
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
  }
  class AudioAdapter {
    <<interface>>
    +speech(endpoint, request) Speech
    +transcription(endpoint, audio, language)
  }
  LessonChecks ..> LessonMoments
  LessonScene ..> LessonMoments
  LessonScene --> Frame
  LessonPlayback *-- StepClock
  LessonPlayback *-- LessonScene
  Storyboard ..> LessonScene
  LectureNarration ..> LessonMoments
  LectureNarration ..> AudioAdapter
```

| Part | Where | State |
| --- | --- | --- |
| `LessonMoments` | [lesson-moments.ts](../../packages/shared/src/lesson/lesson-moments.ts) | Built |
| `LessonScene` | [lesson-scene.ts](../../packages/shared/src/lesson/lesson-scene.ts) | Built. `board` is the step's finished board, which progress and the tutor go by. `stage` is what the learner sees at a moment |
| `StepClock`, `LessonPlayback` | [useStepClock.ts](../../frontend/src/lesson/player/useStepClock.ts), [useLessonPlayback.ts](../../frontend/src/lesson/player/useLessonPlayback.ts) | Built |
| `LectureNarration` | [lecture-narration.ts](../../workers/src/learning/lectures/lecture-narration.ts) | Built |
| `AudioAdapter` | [audio.ts](../../workers/src/ai/media/audio.ts), [fish-audio.ts](../../workers/src/ai/media/fish-audio.ts) | Built. `wordTimes` in the provider registry names the languages a provider times reliably |
| `LessonChecks` | [lesson-checks.ts](../../packages/shared/src/lesson/lesson-checks.ts) | Built for the checks that need only the lesson's data. Of those that need a drawn page, words cut off (`wordsCut` in [drawn.ts](../../frontend/src/lesson/player/drawn.ts)) |
| `Storyboard` | [storyboard.ts](../../packages/shared/src/lesson/storyboard.ts), [LessonStoryboard.vue](../../frontend/src/features/learning/authoring/storyboard/LessonStoryboard.vue), [LessonPicture.vue](../../frontend/src/lesson/player/LessonPicture.vue) | Built |
