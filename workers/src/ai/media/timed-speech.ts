import { z } from 'zod'
import { clipTimes, type SpokenWord } from '@testready/shared'
import { fromBase64 } from '../../platform/crypto/digest'
import { AiProviderError } from '../../platform/web/http'
import type { Speech } from './audio'

/**
 * An event of Fish Audio's timed speech: a piece of the audio, and the words of one stretch of the text (`chunk_seq`) as timed so far,
 * in seconds from where that stretch begins (`alignment`, null before any is). A later event about the same stretch repeats and
 * replaces what an earlier one said, so only the last is read.
 */
const timedSpeechEvent = z.object({
  audio_base64: z.string(), chunk_seq: z.number(), chunk_audio_offset_sec: z.number(), alignment: z.unknown(),
})
const alignment = z.object({ audio_duration: z.number(), segments: z.array(z.object({ text: z.string(), start: z.number(), end: z.number() })) })

function parsedJson(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}

/** The speech of `text` in `body`, the events of its timed speech: its audio, and the times of its words. */
export function timedSpeechOf(text: string, body: string): Speech {
  const audio: Uint8Array<ArrayBuffer>[] = []
  const stretches = new Map<number, { offset: number; aligned: unknown }>()
  for (const line of body.split('\n')) {
    if (!line.startsWith('data:')) continue
    const event = timedSpeechEvent.safeParse(parsedJson(line.slice('data:'.length)))
    if (!event.success) throw new AiProviderError()
    const { audio_base64: piece, chunk_seq: stretch, chunk_audio_offset_sec: offset, alignment: aligned } = event.data
    if (piece) audio.push(fromBase64(piece))
    if (aligned) stretches.set(stretch, { offset, aligned })
  }
  if (!audio.length) throw new AiProviderError()
  const timed = [...stretches].sort(([a], [b]) => a - b).map(([, { offset, aligned }]) => ({ offset, read: alignment.safeParse(aligned) }))
  const words: SpokenWord[] = []
  let seconds = 0
  for (const { offset, read } of timed) {
    // Speech whose times cannot be read is speech all the same.
    if (!read.success) return { audio: joined(audio), mediaType: 'audio/mpeg', times: null }
    seconds = offset + read.data.audio_duration
    words.push(...read.data.segments.map(word => ({ text: word.text, start: offset + word.start, end: offset + word.end })))
  }
  return { audio: joined(audio), mediaType: 'audio/mpeg', times: clipTimes(text, seconds, words) }
}

/** `pieces` as one run of bytes. */
function joined(pieces: readonly Uint8Array[]): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(pieces.reduce((length, piece) => length + piece.length, 0))
  let at = 0
  for (const piece of pieces) {
    bytes.set(piece, at)
    at += piece.length
  }
  return bytes
}
