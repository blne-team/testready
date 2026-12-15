import { z } from 'zod'
import type { HostedErrorCode } from './errors.ts'
import { boardBox, boardView, lessonId, measuredBox, type DocumentPageRef } from './board-object.ts'
import type { ItemResponse, ItemView } from './item.ts'
import type { BoardProposal } from './board.ts'
import { uuidPattern } from './ids.ts'
import { boardLimits, minuteMs, textBodyBytes } from './limits.ts'
import { aiSystemPromptLimits } from './hosted-ai.ts'
import { learningLimits } from './learning.ts'
import { tutorSkillLimits } from './tutor-skills.ts'
import { speechClipBytes } from './speech-clip.ts'
import type { Locale } from './locales.ts'
import type { QuestionMatch } from './search.ts'
import type { TutorCitation } from './material.ts'

/**
 * Tutor bounds. `replyTokens` budgets one reply and `drawingReplyTokens` a board reply that also proposes a drawing or
 * teaches a page; a profile's token cap lowers either. A question is at most `questionChars`. Up to `historyTurns` earlier turns of a
 * conversation go with a question, oldest dropped first so that they depend on at most `historyMaterials` material
 * versions and `historyCatalog` catalog searches. A run makes at most `steps` model requests, the last without tools, and
 * a catalog search gives it `searchQuestions` questions. The mistakes tool reads the learner's `mistakes` most recent
 * open mistakes, a practice set question's with `mistakeExplanationChars` of explanation (with `practice.answers`). The image tool adds up to `imagesPerReply` images, each described
 * in `imageAltChars`. A reply that later turns see keeps `explanationChars` of its text. A run's saved content keeps
 * within `storedContentChars`, below D1's row size. How much of the board state the tutor reads is the site's
 * (`SiteLimitValues.tutorBoardTokens` and `tutorObjectChars`). The tutor is asked to keep a reply under about `replyWords` words unless the learner asks
 * for depth: a sixth of `replyTokens`, so a reply of that length, at well under two tokens a word, leaves most of the budget
 * for depth when asked. A span of at most `quotationChars` in quotation marks before a citation is checked against the
 * cited passage as a quotation.
 */
const replyTokens = 1500
export const tutorLimits = {
  questionChars: 1000, explanationChars: 3000, historyTurns: 6, historyMaterials: 48, historyCatalog: 15, replyTokens,
  replyWords: replyTokens / 6, quotationChars: 1000,
  drawingReplyTokens: 6000, steps: 8, steers: 8, steerChars: 1000, activeMs: 10 * minuteMs, stopCheckMs: 1500, storedReplyChars: 30_000,
  mistakes: 8, mistakeExplanationChars: 600, imagesPerReply: 2, imagePromptChars: 1000, imageAltChars: 240, searchQuestions: 4,
  storedContentChars: 1_000_000,
} as const
/**
 * Study-material passages in one tutor turn. A reply cites at most `total`: `initial` retrieved before the model runs and
 * `search` for each material search, which ranks `searchCandidates` times as many so each material's best passage can
 * come first. A question can start from up to `assigned` passages of a whole learning's cited sections
 * (`assignedFocused` for a lecture or practice question) and as many of the learner's own materials, and from at most
 * `documentPage` passages of a document page in view.
 */
export const tutorPassageLimits = { total: 8, initial: 4, search: 3, searchCandidates: 3, assigned: 4, assignedFocused: 2, documentPage: 3 } as const

/** An earlier turn of a conversation, as the tutor sees it: the learner's message, any steers, and the reply's text. */
export interface TutorTurn {
  message: string
  steers?: string[]
  explanation: string
}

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

/**
 * A tutor reply. A reply on a board names the proposal it staged there (`proposalId`); the proposal itself is kept once,
 * with the board. The reply includes `proposal` only while the learner can still keep or discard the changes.
 */
export interface TutorReply {
  explanation: string
  steers?: string[]
  images?: TutorImage[]
  citations?: TutorCitation[]
  /** An explicit page request ended with an explanation alone. */
  pageNotCreated?: true
  proposalId?: string
  proposal?: BoardProposal
  /** Original teaching after Keep. Independent of subsequent edits to the learner’s copy. */
  drawing?: BoardProposal
  omittedInlineImages?: boolean
}

/**
 * The largest image a learner attaches to a tutor question or a tutor reply shows inline, in bytes: an image a model takes
 * in one request, well inside what the providers accept.
 */
const tutorImageBytes = 2_100_000
/** The longest inline image `data:` URL: `tutorImageBytes` in base64, which carries 3 bytes in 4 characters. */
export const tutorImageDataLimit = tutorImageBytes / 3 * 4
/** The longest HTTPS image link a tutor reply may carry. */
const tutorImageLinkChars = 2048

/** The kinds of tutor conversation: Search's, about an answered practice question, and a learning's. */
export const tutorKinds = ['search', 'practice', 'learning'] as const
export type TutorKind = typeof tutorKinds[number]

/**
 * What a conversation is about. A Search conversation belongs to the sign-in it started in and lasts `searchTtlMs`; a
 * Practice one to an answered question of an attempt; a learning's to the learning, and to one lecture or one of the
 * learner's boards when it is about one. A learning conversation outlives its lecture or board, and stays in the learning.
 */
export type TutorPlace =
  | { kind: 'search' }
  | { kind: 'practice'; attemptId: string; questionId: string }
  | { kind: 'learning'; learningId: string; lectureId: string | null; boardId: string | null }

/**
 * Conversation bounds: a title of `title` characters from the first question, at most `turns` turns in one conversation
 * and `perAccount` conversations an account keeps. A Search conversation can be continued for `searchTtlMs` after it
 * starts. The Learning home lists the learner's `recent` latest learning conversations.
 */
export const tutorConversationLimits = {
  title: 80, turns: 50, perAccount: 500, searchTtlMs: 30 * minuteMs, recent: 3,
} as const

export interface TutorConversationSummary {
  id: string
  place: TutorPlace
  /** The first question, shortened, or what the conversation is about when the tutor answered on the learner's behalf. */
  title: string
  updatedAt: number
}

/**
 * A recorded turn, with the id of the run that answered it. `question` is null when the tutor answered a request made on the
 * learner's behalf (a Practice conversation's first explanation). `reply` is null once what it rested on is out of the
 * learner's reach.
 */
export interface TutorConversationTurn {
  id: string
  index: number
  question: string | null
  reply: TutorReply | null
  /** Whether the learner shared the turn with the site owner. */
  reported: boolean
}

/** `GET /tutor/conversations/:id`: a page of turns, oldest first; `before` starts the earlier page, when there is one. */
export interface TutorConversationPage {
  conversation: TutorConversationSummary
  turns: TutorConversationTurn[]
  before?: number
  /** Whether the learner can still ask in it: its place is in reach and it holds fewer than `turns` turns. */
  available: boolean
}

export interface TutorConversationList {
  conversations: TutorConversationSummary[]
  nextCursor: string | null
}

/**
 * The board a learning question is asked on, as the learner sees it (design/learning.md §7): on a lecture, the published
 * lesson `revision` they play, how many of its steps are on the board (`step`), and the box in board units of each lesson
 * object on it, which only the browser can measure, since it lays the pages out; and the learner's selection, lesson
 * objects and board items alike; and the part of the board in view (`view`, in board units), so the tutor reads the items
 * there first. The Worker reads the objects' words from the published lesson and the items from the stored board, so the
 * browser sends only what it alone knows. The tutor request's body limit bounds how many boxes it carries.
 */
export const tutorBoardState = z.strictObject({
  lesson: z.strictObject({
    revision: z.number().int().min(0),
    step: z.number().int().min(0),
    boxes: z.array(z.strictObject({ id: lessonId, box: measuredBox }))
      .refine(entries => new Set(entries.map(entry => entry.id)).size === entries.length, { message: 'Each object has one box' }),
  }).optional(),
  selection: z.array(z.union([lessonId, z.string().regex(uuidPattern)])).max(boardLimits.selected),
  view: boardView.optional(),
  newPage: z.literal(true).optional(),
  /** Free positions in preference order. The Worker checks them against every readable saved item. */
  pageSpots: z.array(boardBox.pick({ x: true, y: true })).max(boardLimits.pageSpots),
  /** A page in this conversation, independent of the learner’s editable copy. */
  taughtTurn: z.number().int().positive().max(tutorConversationLimits.turns).optional(),
  /** Applied step on the indicated turn or the single selected teaching page. */
  taughtStep: z.number().int().nonnegative().optional(),
})
export type TutorBoardState = z.infer<typeof tutorBoardState>

/**
 * `POST /tutor/conversations/:id/turns`: one question. The first question names the conversation's `place` and creates it
 * with its reply; `previous` is the index of the last turn the learner saw (0 for none). A retry sends the same
 * `submissionId` and receives the turn already recorded. Without `question` the tutor answers the kind's own request on
 * the learner's behalf, which only a Practice conversation's first turn does. A question about a lecture or one of the
 * learner's own boards sends the board state (`board`), and may name the page a document viewer on the board shows
 * (`documentPage`).
 */
interface TutorQuestionFields {
  previous: number
  submissionId: string
  question?: string
  locale: Locale
  image?: string
}
export type TutorQuestion = TutorQuestionFields & (
  | { kind: 'search'; place?: Record<string, never> }
  | { kind: 'practice'; place?: { attemptId: string; questionId: string } }
  | {
    kind: 'learning'; place?: { learningId: string; lectureId?: string; boardId?: string }
    board?: TutorBoardState; documentPage?: DocumentPageRef
  }
)

/** A recorded turn; the first turn also returns the conversation it created, and a Search turn its related questions. */
export interface TutorTurnResult {
  turn: TutorConversationTurn
  conversation?: TutorConversationSummary
  matches?: QuestionMatch[]
}

/**
 * `GET /tutor/conversations/recent?kind=`: the learner's latest conversations of a kind across its places, each with what
 * it is about by name, as a reported turn's context names it.
 */
export interface RecentTutorConversations {
  conversations: (TutorConversationSummary & { context: TutorReportContext })[]
}

/**
 * `POST /tutor/transcriptions?kind=&locale=` with a place's fields, like a list query: a spoken question for a conversation
 * at that place, as text to edit before asking. The body is the recording (`speech-clip.ts`).
 */
export interface TutorTranscription {
  text: string
}

/**
 * `POST /tutor/trials`: staff try a draft tutor configuration on a sample question, as the tutor answers learners: a draft
 * skill among the enabled skills (editors of AI configuration), or a learning's draft guide (its guide previewers), or
 * both. Nothing of the trial is stored but the model's token use.
 */
export interface TutorTrialRequest {
  question: string
  locale: Locale
  /** A draft skill as its `SKILL.md`, which takes the place of an enabled skill of the same name. */
  skill?: string
  /** A learning's draft guide, which the trial teaches with in that learning as its tutor does. */
  guide?: { learningId: string; instructions: string }
  /** A draft of the site's system prompt, in place of the saved one; empty tries the tutor without one. */
  systemPrompt?: string
}
/** The largest `TutorTrialRequest` body: its question with every draft it may try at its longest. */
export const tutorTrialBodyBytes = textBodyBytes(tutorLimits.questionChars + tutorSkillLimits.markdown + learningLimits.guide + aiSystemPromptLimits.chars)

export interface TutorTrial {
  explanation: string
}

/** A tutor turn a learner shared with the site owner, as the owner's list shows it. */
export interface TutorReportSummary {
  id: string
  kind: TutorKind
  /** The conversation's title. */
  title: string
  /** The interface language the learner asked in, which the reply is written in. */
  locale: string
  reportedAt: number
}

/** What a reported turn's conversation is about: the practice question and answers, or the learning and its place. */
export type TutorReportContext =
  | { kind: 'search' }
  /** The question as the learner saw it, and their answer. */
  | { kind: 'practice'; item: ItemView; response: ItemResponse }
  | { kind: 'learning'; learning: string; lecture: string | null; board: string | null }

export interface TutorReport extends TutorReportSummary {
  question: string | null
  context: TutorReportContext
  reply: {
    explanation: string
    citations?: Omit<TutorCitation, 'source'>[]
  }
  /** The run's trace and status, until the owner's trace retention removes the run; the turn itself stays. */
  trace: object | null
  status: number | null
}

/** The raster image formats every stored or inline image may be: question images, board images and tutor images. */
const rasterImageTypes = ['png', 'jpeg', 'gif', 'webp'] as const
type RasterImageType = typeof rasterImageTypes[number]
const rasterDataUrlPattern = new RegExp(`^data:image/(${rasterImageTypes.join('|')});base64,([a-z0-9+/]+={0,2})$`, 'i')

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
function rasterDataUrl(value: string): { mimeType: string; data: string } | undefined {
  const [, mime, data] = rasterDataUrlPattern.exec(value) ?? []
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
 * to precede a tool call, `proposal` events carry the tutor's proposal for the board as it draws, and the stream ends with one `reply` event (the authorized, recorded turn) or one `error` event.
 */
export type TutorStreamEvent = { delta: string } | { reset: true } | { proposal: BoardProposal }
export type TutorStreamError = { status: number; error: HostedErrorCode }

/** A learner's spoken question to the tutor: at most `durationMs` of speech, `bytes` as a whole speech clip (`speech-clip.ts`). */
const recordingDurationMs = 30_000
export const tutorRecordingLimits = { durationMs: recordingDurationMs, bytes: speechClipBytes(recordingDurationMs) } as const
