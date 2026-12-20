import { lessonSteps, narrationLimits, speechLimits, speechParts, speechVoice, type LessonDocument, type LessonNarration } from '@testready/shared'
import type { AiMedia } from '../ai/capabilities'
import { digest } from '../platform/digest'
import { lessonStepsOf, type LessonCopy } from '../platform/lesson-pages'

/** The site's speech provider, model and voices, which decide a clip's audio with its language and text. */
export type NarrationVoice = NonNullable<AiMedia['speech']>

/**
 * A clip's name: the SHA-256 (hex) of the provider, model, voice (the language's, `speechVoice`), language and text that
 * decide its audio, and the voice's pace when it is not the provider's own.
 */
export const narrationClip = /^[0-9a-f]{64}$/
function clipOf(setting: NarrationVoice, language: string, text: string) {
  const { voice, speed } = speechVoice(setting, language)
  return digest(JSON.stringify([setting.provider, setting.model, voice ?? null, language, text, ...speed === speechLimits.speed.normal ? [] : [speed]]))
}

/** A step of a lesson as its narration reads it: its id and what it says. */
export interface SpokenStep { id: string; say: string }

/** The steps of `lesson` in playing order, as their narration reads them. */
const spokenSteps = (lesson: LessonDocument): SpokenStep[] => lessonSteps(lesson).map(({ step }) => ({ id: step.id, say: step.say }))

/** Each step of `steps` that says something, with the parts it says in language `language` and the clip of each. */
export function lessonClips(voice: NarrationVoice, language: string, steps: readonly SpokenStep[]) {
  return Promise.all(steps.filter(step => step.say).map(async step => ({
    id: step.id,
    parts: await Promise.all(speechParts(step.say, narrationLimits.clipChars).map(async say => ({ say, clip: await clipOf(voice, language, say) }))),
  })))
}

/**
 * The narration of the steps `steps` of a lesson in language `language` from the clips its lecture claims: the clips of
 * each step whose every clip is claimed, or null for none.
 */
export async function lessonNarration(voice: NarrationVoice | undefined, language: string, steps: readonly SpokenStep[],
  claimed: readonly string[]): Promise<LessonNarration | null> {
  if (!voice) return null
  const kept = new Set(claimed)
  const voiced = (await lessonClips(voice, language, steps)).filter(step => step.parts.every(part => kept.has(part.clip)))
  return voiced.length ? Object.fromEntries(voiced.map(step => [step.id, step.parts.map(part => part.clip)])) : null
}

/** The clips lecture `lecture` (a SQL expression) claims, as a JSON array column named `clips`. */
export const narrationColumn = (lecture: string) => `(SELECT json_group_array(n.clip) FROM lecture_narration n WHERE n.lecture_id = ${lecture}) AS clips`

/** The narration of `lesson` with the site's `speech` provider, from the row's `narrationColumn`. */
export const narrationOf = (speech: NarrationVoice | undefined, lesson: LessonDocument | null, clips: string) =>
  lesson ? lessonNarration(speech, lesson.lang, spokenSteps(lesson), JSON.parse(clips) as string[]) : Promise.resolve(null)

/** A step of the lesson in `copy` of lecture `lecture` says `text`, a part of its narration (SQL expressions). */
export const says = (lecture: string, copy: LessonCopy, text: string) =>
  `EXISTS (SELECT 1 FROM ${lessonStepsOf(lecture, copy)} WHERE instr(json_extract(step.value, '$.say'), ${text}) > 0)`

/** The draft or the publication of lecture `l` says the text of claim `n`. */
export const lectureSays = (l = 'l', n = 'n') => `(${says(`${l}.id`, 'draft', `${n}.said`)} OR ${says(`${l}.id`, 'publication', `${n}.said`)})`

/**
 * Prepared lesson narration: stored files, one clip per part of a step's narration, content-addressed by the SHA-256 of
 * what decides its audio, so identical narration is synthesized once and shared; each lecture whose lesson says a clip
 * names it (`lecture_narration`). SQL on the claim `file`: a lecture naming it says its text in its draft or publication.
 */
export const narrationClipUse = `EXISTS (SELECT 1 FROM lecture_narration n JOIN learning_lectures l ON l.id = n.lecture_id
  WHERE n.clip = file.key AND ${lectureSays('l', 'n')})`
