import { storedFileLimits } from './saas.ts'

export const recordingTypes = ['video/mp4', 'audio/mpeg'] as const
type RecordingType = typeof recordingTypes[number]

/**
 * Lecture recordings and their transcripts. An upload no lecture draft or publication names yet is kept for `claimMs`, so
 * an author can save the lecture that uses it, and then removed.
 */
export const recordingLimits = {
  bytes: 24 * 1024 * 1024, durationMs: 30 * 60_000, cues: 240, cueChars: 800, chapterChars: 100, textChars: 20_000, claimMs: storedFileLimits.mediaClaimMs,
} as const
/** The tutor reads at most `count` transcript cues within `windowMs` of the moment a learner asks about. */
export const recordingMomentCues = { windowMs: 15_000, count: 5 } as const
export interface RecordingCue {
  startMs: number
  endMs: number
  text: string
  chapter?: string
  checkpoint?: true
}

export interface LectureRecording {
  id: string
  contentType: RecordingType
  durationMs: number
  cues: RecordingCue[]
}

export interface RecordingMoment {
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

export function validRecordingCues(cues: RecordingCue[], durationMs: number) {
  return cues.length <= recordingLimits.cues && cues.filter(cue => cue.checkpoint).length <= 1 && cues.every((cue, index) =>
    Number.isSafeInteger(cue.startMs) && Number.isSafeInteger(cue.endMs) && cue.startMs >= 0 &&
    cue.endMs > cue.startMs && cue.endMs <= durationMs && (!index || cue.startMs >= cues[index - 1]!.startMs) &&
    !!cue.text.trim() && cue.text.length <= recordingLimits.cueChars && (!cue.chapter || cue.chapter.length <= recordingLimits.chapterChars)) &&
    cues.reduce((total, cue) => total + cue.text.length + (cue.chapter?.length ?? 0), 0) <= recordingLimits.textChars
}

// Cue identifiers can label a chapter or link the lecture's practice checkpoint to a moment.
export function parseCaptions(value: string, durationMs: number): RecordingCue[] | null {
  if (!value.trim()) return []
  const [header, ...blocks] = value.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').trim().split(/\n[\t ]*\n+/)
  if (!/^WEBVTT(?:[\t ].*)?(?:\n(?!.*-->)[^\n]+)*$/.test(header ?? '')) return null
  const cues: RecordingCue[] = []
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
  return validRecordingCues(cues, durationMs) ? cues : null
}

export function recordingCaptions(cues: RecordingCue[], includeChapters = false) {
  const timecode = (ms: number) => `${String(Math.floor(ms / 60_000)).padStart(2, '0')}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}.${String(ms % 1000).padStart(3, '0')}`
  return 'WEBVTT\n\n' + cues.map(({ startMs, endMs, text, chapter, checkpoint }) => {
    const identifier = !includeChapters ? '' : checkpoint ? 'Practice checkpoint\n' : chapter ? `Chapter: ${chapter}\n` : ''
    return `${identifier}${timecode(startMs)} --> ${timecode(endMs)}\n${includeChapters ? text : text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')}`
  }).join('\n\n') + '\n'
}
