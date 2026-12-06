import type { HostedErrorCode } from './errors'
import type { CanvasProposal } from './learning-canvas'
import type { TutorCitation } from './study-material'

/** An image shown with a tutor reply: a validated inline raster image. */
export interface TutorImage {
  src: string
  alt?: string
}

/** Where a Markdown image in a tutor reply points: inline raster data, or an HTTPS link that opens externally. */
interface TutorImageSource {
  kind: 'inline' | 'link'
  src: string
}

export interface TutorReply {
  explanation: string
  steers?: string[]
  images?: TutorImage[]
  citations?: TutorCitation[]
  turnId?: string
  canvasOutputId?: string
  canvas?: CanvasProposal
  omittedInlineImages?: boolean
}

export const practiceTutorTurnLimit = 50
/** A Practice Tutor conversation can be resumed for this many days after it starts. */
export const practiceTutorConversationDays = 30
export const tutorImageDataLimit = 2_800_000
/** The longest HTTPS image link a tutor reply may carry. */
const tutorImageLinkChars = 2048

export type TutorConversationReply = TutorReply & { turnId: string }

export interface SavedPracticeTutorTurn {
  message: string | null
  reply: TutorConversationReply
  reported: boolean
}

export interface PracticeTutorReportSummary {
  id: string
  /** The interface language the learner asked in, which the reply is written in. */
  locale: string
  reportedAt: number
  bankSlug: string
}

export interface PracticeTutorReport extends Omit<PracticeTutorReportSummary, 'bankSlug'> {
  message: string | null
  stem: string
  options: string[]
  expectedAnswer: string
  referenceAnalysis: string
  learnerAnswer: string
  reply: {
    explanation: string
    citations?: Omit<TutorCitation, 'href'>[]
    imageDescriptions?: string[]
  }
  trace: object
  status: number | null
}

const rasterImageTypes = ['png', 'jpeg', 'gif', 'webp'] as const
type RasterImageType = typeof rasterImageTypes[number]

const imageSignatures: Record<RasterImageType, (head: string) => boolean> = {
  png: head => head.startsWith('\x89PNG\r\n\x1a\n'),
  jpeg: head => head.startsWith('\xff\xd8\xff'),
  gif: head => head.startsWith('GIF8'),
  webp: head => head.startsWith('RIFF') && head.slice(8, 12) === 'WEBP',
}

/** The raster image format that the given bytes start with, read as a binary string of at least 12 characters. */
export function rasterImageType(head: string): RasterImageType | undefined {
  return rasterImageTypes.find(type => imageSignatures[type](head))
}

/**
 * The media type and base64 data of a raster image `data:` URL: padded base64 whose bytes start with the raster format
 * the URL names.
 */
export function rasterDataUrl(value: string): { mimeType: string; data: string } | undefined {
  const [, mime, data] = /^data:image\/(png|jpeg|gif|webp);base64,([a-z0-9+/]+={0,2})$/i.exec(value) ?? []
  if (!mime || !data || data.length < 16 || data.length % 4 !== 0) return
  const type = mime.toLowerCase()
  if (rasterImageType(atob(data.slice(0, 16))) === type) return { mimeType: `image/${type}`, data }
}

/** The media type and base64 data of an inline tutor image: a raster image `data:` URL within `tutorImageDataLimit`. */
export function inlineTutorImage(value: string) {
  return value.length <= tutorImageDataLimit ? rasterDataUrl(value) : undefined
}

export function tutorImageSource(value: unknown): TutorImageSource | undefined {
  if (typeof value !== 'string') return
  if (value.startsWith('data:')) return inlineTutorImage(value) && { kind: 'inline', src: value }
  if (value.length > tutorImageLinkChars) return
  try {
    const url = new URL(value)
    if (url.protocol === 'https:' && !url.username && !url.password) return { kind: 'link', src: url.href }
  } catch {
    // A model may return a relative URL or an invalid image reference.
  }
}

/**
 * Streamed tutor replies use Server-Sent Events: `text` events carry reply deltas, `reset` discards text that turned out
 * to precede a tool call, and the stream ends with one `reply` event (the authorized, recorded turn) or one `error` event.
 */
export type TutorStreamEvent = { delta: string } | { reset: true } | { canvas: CanvasProposal }
export type TutorStreamError = { status: number; error: HostedErrorCode }

/** Voice questions are 16-bit mono PCM WAV with the canonical 44-byte header. */
export const tutorRecordingFormat = { headerBytes: 44, bytesPerSample: 2 } as const

const recordingDurationMs = 30_000
const recordingSampleRate = 16_000
/** A learner's spoken question to the tutor: at most `durationMs` of audio at `sampleRate`, `bytes` as a whole WAV file. */
export const tutorRecordingLimits = {
  durationMs: recordingDurationMs,
  sampleRate: recordingSampleRate,
  bytes: tutorRecordingFormat.headerBytes + recordingDurationMs / 1000 * recordingSampleRate * tutorRecordingFormat.bytesPerSample,
} as const

export function tutorRecordingHeader(samples: number, sampleRate: number = tutorRecordingLimits.sampleRate) {
  const { headerBytes, bytesPerSample } = tutorRecordingFormat
  const dataBytes = samples * bytesPerSample
  const header = new Uint8Array(headerBytes)
  header.set(new TextEncoder().encode('RIFF'), 0)
  header.set(new TextEncoder().encode('WAVEfmt '), 8)
  header.set(new TextEncoder().encode('data'), 36)
  const view = new DataView(header.buffer)
  view.setUint32(4, headerBytes - 8 + dataBytes, true)
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true) // PCM
  view.setUint16(22, 1, true) // Mono
  view.setUint32(24, sampleRate, true)
  view.setUint32(28, sampleRate * bytesPerSample, true)
  view.setUint16(32, bytesPerSample, true)
  view.setUint16(34, bytesPerSample * 8, true)
  view.setUint32(40, dataBytes, true)
  return header
}
