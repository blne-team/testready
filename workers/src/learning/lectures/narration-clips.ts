import {
  decodeClipTimes, lessonSteps, narrationLimits, speechLimits, speechParts, speechVoice, stepPhrases, timedPhrases, type LessonDocument, type LessonNarration, type LessonStep,
} from '@testready/shared'
import type { Scope } from '../../access/access'
import type { AiMedia } from '../../ai/media/capabilities'
import { digest } from '../../platform/crypto/digest'
import { lessonStepsOf, type LessonCopy } from '../../platform/storage/lesson-pages'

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

/** A step of a lesson as its narration reads it: its id, what it says, and what it times by the phrases it says. */
export type SpokenStep = Pick<LessonStep, 'id' | 'say' | 'ops' | 'cues' | 'focus'>

/** The steps of `lesson` in playing order, as their narration reads them. */
const spokenSteps = (lesson: LessonDocument): SpokenStep[] => lessonSteps(lesson).map(({ step }) => step)

/** Each step of `steps` that says something, with the parts it says in language `language` and the clip of each. */
export function lessonClips<Step extends Pick<SpokenStep, 'id' | 'say'>>(voice: NarrationVoice, language: string, steps: readonly Step[]) {
  return Promise.all(steps.filter(step => step.say).map(async step => ({
    step,
    parts: await Promise.all(speechParts(step.say, narrationLimits.clipChars).map(async say => ({ say, clip: await clipOf(voice, language, say) }))),
  })))
}

/**
 * The narration of the steps `steps` of a lesson in language `language` from the clips its lecture claims: the clips of
 * each step whose every clip is claimed, with when it says the phrases it names where those clips have word times
 * (`narration_times`), or null for none.
 */
export async function lessonNarration({ db, organization }: Pick<Scope, 'db' | 'organization'>, voice: NarrationVoice | undefined, language: string, steps: readonly SpokenStep[],
  claimed: readonly string[]): Promise<LessonNarration | null> {
  if (!voice) return null
  const kept = new Set(claimed)
  const voiced = (await lessonClips(voice, language, steps)).filter(step => step.parts.every(part => kept.has(part.clip)))
  if (!voiced.length) return null
  const spoken = voiced.map(({ step, parts }) => ({ step, clips: parts.map(part => part.clip), named: stepPhrases(step) }))
  const times = await wordTimes(db, organization, spoken.filter(({ named }) => named.length).flatMap(({ clips }) => clips))
  return Object.fromEntries(spoken.map(({ step, clips, named }) => {
    const phrases = timedPhrases(step.say, named, clips.map(clip => times.get(clip) ?? null))
    return [step.id, { clips, ...phrases.length && { phrases } }]
  }))
}

/** The word times of those of `clips` that have them; nothing is read when no step names a phrase. */
async function wordTimes(db: D1Database, organization: string, clips: readonly string[]) {
  if (!clips.length) return new Map<string, ReturnType<typeof decodeClipTimes>>()
  const { results } = await db.prepare('SELECT clip, words FROM narration_times WHERE organization_id = ? AND clip IN (SELECT value FROM json_each(?))')
    .bind(organization, JSON.stringify(clips)).all<{ clip: string; words: string }>()
  return new Map(results.map(row => [row.clip, decodeClipTimes(row.words)]))
}

/** The clips lecture `lecture` (a SQL expression) claims, as a JSON array column named `clips`. */
export const narrationColumn = (lecture: string) => `(SELECT json_group_array(n.clip) FROM lecture_narration n WHERE n.organization_id = ?1 AND n.lecture_id = ${lecture}) AS clips`

/** The narration of `lesson` with the site's `speech` provider, from the row's `narrationColumn`. */
export const narrationOf = (scope: Pick<Scope, 'db' | 'organization'>, speech: NarrationVoice | undefined, lesson: LessonDocument | null, clips: string) =>
  lesson ? lessonNarration(scope, speech, lesson.lang, spokenSteps(lesson), JSON.parse(clips) as string[]) : Promise.resolve(null)

/** A step of the lesson in `copy` of lecture `lecture` says `text`, a part of its narration (SQL expressions). */
export const says = (lecture: string, copy: LessonCopy, text: string, organization?: string) =>
  `EXISTS (SELECT 1 FROM ${lessonStepsOf(lecture, copy, organization)} WHERE instr(json_extract(step.value, '$.say'), ${text}) > 0)`

/** The draft or the publication of lecture `lecture` (a SQL expression) says the text of claim `n`. */
export const lectureSays = (lecture = 'l.id') => `(${(['draft', 'publication'] as const).map(copy => says(lecture, copy, 'n.said', 'n.organization_id')).join(' OR ')})`

/**
 * Prepared lesson narration: stored files, one clip per part of a step's narration, content-addressed by the SHA-256 of
 * what decides its audio, so identical narration is synthesized once and shared; each lecture whose lesson says a clip
 * names it (`lecture_narration`). SQL on the claim `file`: a lecture names it. It names its index: without statistics
 * SQLite would read every clip of the organization for each one, and the daily sweep alone would take more rows than D1's
 * Free plan has in a day.
 */
export const narrationClipUse = `EXISTS (SELECT 1 FROM lecture_narration n INDEXED BY lecture_narration_clip
  WHERE n.organization_id = file.organization_id AND n.clip = file.key)`

/**
 * Takes from the lectures rewritten since the last run the clips that neither their draft nor their publication says any
 * more. A lecture names a clip only while it says it, so the others have none to look for.
 */
export const forgetUnsaidClips = (db: D1Database) => db.batch([
  db.prepare(`DELETE FROM lecture_narration AS n WHERE (n.organization_id, n.lecture_id) IN (SELECT organization_id, lecture_id FROM rewritten_lectures)
    AND NOT ${lectureSays('n.lecture_id')}`),
  db.prepare('DELETE FROM rewritten_lectures'),
])
