import { z } from 'zod'
import { narrationClipLimits } from '../base/limits.ts'
import { speechParts } from '../assistant/speech-text.ts'

/**
 * The moments of a lesson's step: a share of the step, or a phrase of its narration, said when the voice says it
 * (design/lesson-timing.md). A step's narration is said in clips (`speechParts`), each an equal part of the step, so every
 * moment has one position from 0 to 1, whether a phrase's time is known (`TimedPhrase`) or estimated from its place in
 * the text. No clock, browser or database lives here.
 */
const phrase = z.strictObject({
  said: z.string().trim().min(1).max(narrationClipLimits.phraseChars),
  /** Which time the narration says it, from 1; needed only when it says it more than once. */
  nth: z.number().int().min(1).optional(),
  /** Its start when not given. */
  edge: z.enum(['start', 'end']).optional(),
})
export const moment = z.union([z.number().min(0).max(1), phrase])
export type Phrase = z.infer<typeof phrase>
export type Moment = z.infer<typeof moment>

/** When a phrase of a step is said, as positions in the step; `nth` counts from 1. */
export interface TimedPhrase { said: string; nth: number; start: number; end: number }

/** A stretch of a step's narration, by its characters. */
interface TextRange { from: number; to: number }
/** Why a phrase has no place in the narration. */
export type PhraseProblem = { problem: 'phrase_missing'; closest: string } | { problem: 'phrase_repeated'; times: number }

const wordCharacter = /[\p{L}\p{M}\p{N}]/u
/** Scripts that put no spaces between words, where a phrase may begin and end at any character. */
const unspaced = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}ー\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u

/** Whether position `at` of `text` lies inside a word. */
function insideWord(text: string, at: number) {
  const [before, after] = [text[at - 1], text[at]]
  return !!before && !!after && [before, after].every(character => wordCharacter.test(character) && !unspaced.test(character))
}

/** Where `text` says `said` in whole words. */
function occurrences(text: string, said: string) {
  const places: number[] = []
  for (let at = text.indexOf(said); at >= 0; at = text.indexOf(said, at + 1)) {
    if (!insideWord(text, at) && !insideWord(text, at + said.length)) places.push(at)
  }
  return places
}

/** What the narration says nearest to a phrase it lacks: the phrase in another case, or the first of its longer words; empty for neither. */
function closestTo(text: string, said: string) {
  const [at] = occurrences(text.toLowerCase(), said.toLowerCase())
  if (at !== undefined) return text.slice(at, at + said.length)
  return said.split(/\s+/).find(word => word.length > 3 && occurrences(text, word).length) ?? ''
}

/** The narration of a step as its phrases are looked up in it: composed the same way as they are. */
const composed = (text: string) => text.normalize('NFC')

/** Where the narration `say` says `phrase`, as it is written there. */
export function phrasePlace(say: string, { said, nth }: Phrase): TextRange | PhraseProblem {
  const [text, wanted] = [composed(say), composed(said)]
  const places = occurrences(text, wanted)
  if (places.length > 1 && nth === undefined) return { problem: 'phrase_repeated', times: places.length }
  const from = places[(nth ?? 1) - 1]
  return from === undefined ? { problem: 'phrase_missing', closest: closestTo(text, wanted) } : { from, to: from + wanted.length }
}

/**
 * Text a voice says in more or other words than it is written with, after which a speech provider's word times are wrong:
 * symbols, units and superscripts, digits joined into decimals or times, and numbers of three digits or more.
 */
const shorthand = /[\p{S}%‰/\\&@#*Ωµμ²³¹⁰-₟]|\p{Nd}[.,:]\p{Nd}|\p{Nd}{3,}/u
/** The first shorthand in the narration `say`, or undefined when it is written as it is spoken. */
export const unspokenText = (say: string) => shorthand.exec(composed(say))?.[0]

/** The clips a step's narration is said in, each with where it begins and ends in the narration. */
function clipRanges(say: string): TextRange[] {
  const text = composed(say)
  let after = 0
  return speechParts(text, narrationClipLimits.chars).map(part => {
    const from = text.indexOf(part, after)
    after = from + part.length
    return { from, to: after }
  })
}

/** The clip that says character `at` of the narration, or for an `end` the character before it. */
const clipAt = (clips: readonly TextRange[], at: number, end: boolean) =>
  Math.max(0, clips.findIndex(clip => end ? at <= clip.to : at < clip.to))

/** Whether the narration says the stretch from `from` to `to` in one clip, within which a movement is timed. */
export function inOneClip(say: string, { from, to }: TextRange) {
  const clips = clipRanges(say)
  return clipAt(clips, from, false) === clipAt(clips, to, true)
}

/** How long a voice takes over a character, against a letter: a Han character or a Hangul block is a syllable, a kana a shorter one, and punctuation a pause. */
function spokenWeight(character: string) {
  if (/[\p{Script=Han}\p{Script=Hangul}]/u.test(character)) return 2.6
  if (/[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(character)) return 2
  if (/[.。!?！？]/.test(character)) return 10
  return /[,，;；:：、،]/.test(character) ? 6 : 1
}
/** How long a voice takes over `text`, in letters: about fifteen a second. */
export const spokenLength = (text: string) => [...text].reduce((length, character) => length + spokenWeight(character), 0)

/** The position of character `at` of the narration, estimated from its place in the clip that says it. */
function estimatedPosition(say: string, clips: readonly TextRange[], at: number, end: boolean) {
  const index = clipAt(clips, at, end)
  const clip = clips[index]!
  const text = composed(say).slice(clip.from, clip.to)
  return (index + spokenLength(text.slice(0, Math.max(0, at - clip.from))) / spokenLength(text)) / clips.length
}

/** The position from 0 to 1 of `moment` in a step that says `say`: a phrase's known time in `timed`, or else its estimate. */
export function momentPosition(say: string, moment: Moment, timed: readonly TimedPhrase[] = []): number {
  if (typeof moment === 'number') return moment
  const { said, nth = 1, edge = 'start' } = moment
  const known = timed.find(phrase => phrase.said === said && phrase.nth === nth)
  if (known) return known[edge]
  const place = phrasePlace(say, { said, nth })
  // A lesson is checked as it is saved, so its phrases have their places.
  return 'problem' in place ? 0 : estimatedPosition(say, clipRanges(say), edge === 'start' ? place.from : place.to, edge === 'end')
}

/** A word of a clip as a speech provider times it, in seconds from the clip's start. */
export interface SpokenWord { text: string; start: number; end: number }
/** A clip's word times: its length in seconds, and each word's place in its text with its time. */
export interface ClipTimes { seconds: number; words: (TextRange & { start: number; end: number })[] }

/**
 * Speech of `text` that lasts `seconds`, with each of the provider's `words` at its place in the text; null when the times
 * cannot be trusted: a word the text lacks, a long gap where the text has only a space, or several words at one moment.
 */
export function clipTimes(text: string, seconds: number, words: readonly SpokenWord[]): ClipTimes | null {
  const { gapSeconds, together } = narrationClipLimits.trusted
  const placed: ClipTimes['words'] = []
  for (const { text: word, start, end } of words) {
    const from = text.indexOf(word, placed.at(-1)?.to ?? 0)
    if (from < 0) return null
    const before = placed.at(-1)
    if (before && start - before.end > gapSeconds && !text.slice(before.to, from).trim()) return null
    placed.push({ from, to: from + word.length, start, end })
    if (placed.length >= together && placed.slice(-together).every(entry => entry.start === start)) return null
  }
  return placed.length && seconds > 0 ? { seconds, words: placed } : null
}

const base = 36
const hundredths = (seconds: number) => Math.round(seconds * 100)
/** `times` as compact text: the clip's length, then each word's gap from the one before, length, delay and duration. */
export function encodeClipTimes({ seconds, words }: ClipTimes): string {
  let [place, moment] = [0, 0]
  return [hundredths(seconds).toString(base), ...words.map(({ from, to, start, end }) => {
    const entry = [from - place, to - from, hundredths(start) - moment, hundredths(end) - hundredths(start)]
    ;[place, moment] = [to, hundredths(start)]
    return entry.map(value => value.toString(base)).join(',')
  })].join(';')
}

/** The times `encodeClipTimes` wrote. */
export function decodeClipTimes(text: string): ClipTimes {
  const [length, ...entries] = text.split(';')
  let [place, moment] = [0, 0]
  return {
    seconds: parseInt(length!, base) / 100,
    words: entries.map(entry => {
      const [gap, size, delay, duration] = entry.split(',').map(value => parseInt(value, base)) as [number, number, number, number]
      const from = place + gap
      ;[place, moment] = [from + size, moment + delay]
      return { from, to: place, start: moment / 100, end: (moment + duration) / 100 }
    }),
  }
}

/**
 * When a step that says `say` says each of `phrases`, from the word times of its clips in order (null for a clip without
 * them). A phrase that begins or ends in a clip without times is left out, for the player to estimate. A phrase lasts at
 * least `narrationClipLimits.moveMs` where its clip has room, as a provider gives some words no length.
 */
export function timedPhrases(say: string, phrases: readonly Phrase[], clips: readonly (ClipTimes | null)[]): TimedPhrase[] {
  const ranges = clipRanges(say)
  const position = (index: number, seconds: number) => (index + Math.min(1, seconds / clips[index]!.seconds)) / ranges.length
  const named = new Map(phrases.map(({ said, nth = 1 }) => [`${nth} ${said}`, { said, nth }]))
  return [...named.values()].flatMap(({ said, nth }) => {
    const place = phrasePlace(say, { said, nth })
    if ('problem' in place) return []
    const [first, last] = [clipAt(ranges, place.from, false), clipAt(ranges, place.to, true)]
    const start = clips[first]?.words.find(word => word.to > place.from - ranges[first]!.from)?.start
    const end = clips[last]?.words.filter(word => word.from < place.to - ranges[last]!.from).at(-1)?.end
    if (start === undefined || end === undefined) return []
    const until = first === last ? Math.max(end, start + narrationClipLimits.moveMs / 1000) : end
    return [{ said, nth, start: position(first, start), end: position(last, until) }]
  })
}
