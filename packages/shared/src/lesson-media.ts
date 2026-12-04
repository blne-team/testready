export const lessonMediaTypes = ['video/mp4', 'audio/mpeg'] as const
export type LessonMediaType = typeof lessonMediaTypes[number]

export const lessonMediaLimits = { bytes: 24 * 1024 * 1024, durationMs: 30 * 60_000, cues: 240, cueChars: 800, textChars: 20_000 } as const
export const tutorRecordingLimits = { durationMs: 30_000, sampleRate: 16_000, bytes: 960_044 } as const

/** Voice questions are 16-bit mono PCM WAV with the canonical 44-byte header. */
export const tutorRecordingFormat = { headerBytes: 44, bytesPerSample: 2 } as const

export function tutorRecordingHeader(samples: number, sampleRate: number = tutorRecordingLimits.sampleRate) {
  const header = new Uint8Array(tutorRecordingFormat.headerBytes)
  header.set(new TextEncoder().encode('RIFF'), 0)
  header.set(new TextEncoder().encode('WAVEfmt '), 8)
  header.set(new TextEncoder().encode('data'), 36)
  const view = new DataView(header.buffer)
  view.setUint32(4, 36 + samples * 2, true)
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true) // PCM
  view.setUint16(22, 1, true) // Mono
  view.setUint32(24, sampleRate, true)
  view.setUint32(28, sampleRate * 2, true)
  view.setUint16(32, 2, true)
  view.setUint16(34, 16, true)
  view.setUint32(40, samples * 2, true)
  return header
}

export interface LessonMediaCue {
  startMs: number
  endMs: number
  text: string
  chapter?: string
  checkpoint?: true
}

export interface LessonMedia {
  id: string
  contentType: LessonMediaType
  durationMs: number
  cues: LessonMediaCue[]
}

export interface LessonMediaMoment {
  id: string
  revision: number
  timeMs: number
}

export function formatMediaTime(ms: number) {
  const seconds = Math.floor(ms / 1000)
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
}

function fromTimecode(value: string) {
  const match = /^(?:(\d{2,}):)?([0-5]\d):([0-5]\d)\.(\d{3})$/.exec(value)
  if (!match) return NaN
  return ((Number(match[1] ?? 0) * 60 + Number(match[2])) * 60 + Number(match[3])) * 1000 + Number(match[4])
}

export function validMediaCues(cues: LessonMediaCue[], durationMs: number) {
  return cues.length <= lessonMediaLimits.cues && cues.filter(cue => cue.checkpoint).length <= 1 && cues.every((cue, index) =>
    Number.isSafeInteger(cue.startMs) && Number.isSafeInteger(cue.endMs) && cue.startMs >= 0 &&
    cue.endMs > cue.startMs && cue.endMs <= durationMs && (!index || cue.startMs >= cues[index - 1]!.startMs) &&
    !!cue.text.trim() && cue.text.length <= lessonMediaLimits.cueChars && (!cue.chapter || cue.chapter.length <= 100)) &&
    cues.reduce((total, cue) => total + cue.text.length + (cue.chapter?.length ?? 0), 0) <= lessonMediaLimits.textChars
}

// Cue identifiers can label a chapter or link the lesson's practice set to a moment.
export function parseLessonCaptions(value: string, durationMs: number): LessonMediaCue[] | null {
  if (!value.trim()) return []
  const [header, ...blocks] = value.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').trim().split(/\n[\t ]*\n+/)
  if (!/^WEBVTT(?:[\t ].*)?(?:\n(?!.*-->)[^\n]+)*$/.test(header ?? '')) return null
  const cues: LessonMediaCue[] = []
  for (const block of blocks) {
    if (/^NOTE(?:\s|$)/.test(block)) continue
    const lines = block.split('\n')
    const identifier = lines[0]?.includes('-->') ? '' : lines.shift() ?? ''
    const times = /^(\S+)\s+-->\s+(\S+)(?:\s+.*)?$/.exec(lines.shift() ?? '')
    if (!times) return null
    const chapter = identifier.startsWith('Chapter: ') ? identifier.slice(9).trim() : ''
    cues.push({ startMs: fromTimecode(times[1]!), endMs: fromTimecode(times[2]!), text: lines.join('\n').trim(),
      ...(chapter && { chapter }), ...(identifier === 'Practice checkpoint' && { checkpoint: true as const }) })
  }
  return validMediaCues(cues, durationMs) ? cues : null
}

export function lessonCaptions(cues: LessonMediaCue[], includeChapters = false) {
  const timecode = (ms: number) => `${String(Math.floor(ms / 60_000)).padStart(2, '0')}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}.${String(ms % 1000).padStart(3, '0')}`
  return 'WEBVTT\n\n' + cues.map(({ startMs, endMs, text, chapter, checkpoint }) => {
    const identifier = !includeChapters ? '' : checkpoint ? 'Practice checkpoint\n' : chapter ? `Chapter: ${chapter}\n` : ''
    return `${identifier}${timecode(startMs)} --> ${timecode(endMs)}\n${includeChapters ? text : text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')}`
  }).join('\n\n') + '\n'
}
