import { newId, type LectureDeck, type LectureNarration, type Locale } from '@testready/shared'
import type { AiMedia } from '../ai/capabilities'
import { contentLocaleSql } from '../platform/site-languages'

/**
 * Prepared lecture narration: one clip per beat, named by the SHA-256 of what decides its audio and claimed for each
 * lecture whose deck says it (`lecture_narration`). Each synthesis is stored in the private LECTURE_RECORDINGS bucket
 * under a fresh key, which its claims record: a key the sweep finds unclaimed is never claimed again.
 */
export const narrationObjectKey = () => `narration/${newId()}`

/** What decides a clip's audio besides its text: the deployment's speech provider, model and voice, and the content language. */
export interface NarrationVoice { speech: NonNullable<AiMedia['speech']>; language: Locale }

export const narrationVoice = (speech: AiMedia['speech'], language: Locale): NarrationVoice | null => speech ? { speech, language } : null

async function clipOf({ speech, language }: NarrationVoice, text: string) {
  const named = JSON.stringify([speech.provider, speech.model, speech.voice ?? null, language, text])
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(named)))
  return Array.from(digest, byte => byte.toString(16).padStart(2, '0')).join('')
}

/** Each slide of `deck` with the clip of each of its beats, in beat order. */
export function deckClips(voice: NarrationVoice, deck: LectureDeck) {
  return Promise.all(deck.slides.map(async slide => ({
    id: slide.id,
    beats: await Promise.all(slide.narration.map(async ({ say }) => ({ say, clip: await clipOf(voice, say) }))),
  })))
}

/** The narration of `deck` from the clips its lecture claims: each slide whose every beat has its clip. */
export async function deckNarration(voice: NarrationVoice | null, deck: LectureDeck | null, claimed: string[]): Promise<LectureNarration | null> {
  if (!voice || !deck) return null
  const kept = new Set(claimed)
  const slides = (await deckClips(voice, deck)).filter(slide => slide.beats.every(beat => kept.has(beat.clip)))
  return slides.length ? Object.fromEntries(slides.map(slide => [slide.id, slide.beats.map(beat => beat.clip)])) : null
}

/** Columns read beside lecture `lecture` (a SQL expression) for its narration: the clips it claims and the content language. */
export const narrationColumns = (lecture: string) => `(SELECT json_group_array(n.clip) FROM lecture_narration n WHERE n.lecture_id = ${lecture}) AS clips,
  ${contentLocaleSql} AS contentLocale`
export interface NarrationColumns { clips: string; contentLocale: Locale }

/** The narration of `deck` with the deployment's `speech` provider, from the row's `narrationColumns`. */
export const narrationOf = (speech: AiMedia['speech'], deck: LectureDeck | null, row: NarrationColumns) =>
  deckNarration(narrationVoice(speech, row.contentLocale), deck, JSON.parse(row.clips) as string[])

/** A beat of the deck in lecture snapshot `snapshot` says `text` (both SQL expressions). */
export const says = (snapshot: string, text: string) => `EXISTS (SELECT 1 FROM json_each(${snapshot}, '$.deck.slides') slide,
  json_each(slide.value, '$.narration') beat WHERE json_extract(beat.value, '$.say') = ${text})`

/** The draft or the publication of lecture `l` says the text of claim `n`. */
export const lectureSays = (l = 'l', n = 'n') => `(${says(`${l}.draft`, `${n}.said`)} OR ${says(`${l}.publication`, `${n}.said`)})`

/** D1 claim cleanup and the live R2 keys for the sweep of the LECTURE_RECORDINGS bucket. */
export const unsaidNarration = `DELETE FROM lecture_narration AS n
  WHERE NOT EXISTS (SELECT 1 FROM learning_lectures l WHERE l.id = n.lecture_id AND ${lectureSays()})`
export const claimedNarration = `SELECT DISTINCT object_key AS key FROM lecture_narration WHERE object_key IN (SELECT value FROM json_each(?1))`
