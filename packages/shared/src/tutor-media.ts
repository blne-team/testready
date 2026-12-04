import type { HostedErrorCode } from './errors'
import type { CanvasProposal } from './learning-canvas'
import type { TutorCitation } from './study-material'

/** An image shown with a tutor reply: a validated inline raster image. */
export interface TutorImage {
  src: string
  alt?: string
}

/** Where a Markdown image in a tutor reply points: inline raster data, or an HTTPS link that opens externally. */
export interface TutorImageSource {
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
export const tutorImageDataLimit = 2_800_000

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

export function tutorImageSource(value: unknown): TutorImageSource | undefined {
  if (typeof value !== 'string') return
  if (value.startsWith('data:')) {
    // Cap the encoded size and allow only raster formats supported by the tutor.
    if (value.length > tutorImageDataLimit) return
    const [, mime, encoded] = /^data:image\/(png|jpeg|gif|webp);base64,([a-z0-9+/]+={0,2})$/i.exec(value) ?? []
    if (!mime || !encoded || encoded.length < 16 || encoded.length % 4 !== 0) return
    const bytes = atob(encoded.slice(0, 16))
    const signatures = { png: '\x89PNG\r\n\x1a\n', jpeg: '\xff\xd8\xff', gif: 'GIF8' }
    const format = mime.toLowerCase()
    const valid = format === 'webp'
      ? bytes.startsWith('RIFF') && bytes.endsWith('WEBP')
      : bytes.startsWith(signatures[format as keyof typeof signatures])
    if (valid) return { kind: 'inline', src: value }
    return
  }
  if (value.length > 2048) return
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
