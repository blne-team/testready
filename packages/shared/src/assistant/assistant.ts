import { z } from 'zod'
import { kibibyte, minuteMs } from '../base/limits.ts'
import type { Permission } from '../access/permissions.ts'
import { speechClipBytes } from './speech-clip.ts'

/** How long someone may speak a question: about as many words as a question holds. */
const spokenMs = minuteMs

/**
 * The assistant on every page (design/platform/assistant.md): what a person asks it, where, and what it answers. A
 * conversation belongs to the person and goes with them from page to page, so each of its turns says where it was asked.
 */
export const assistantLimits = {
  /** What a person asks, and what they point at as they ask. */
  questionChars: 2000, aboutChars: 500,
  titleChars: 80, conversations: 500, turns: 100, conversationPage: 24, turnPage: 20,
  /**
   * How a run is bounded: model requests, the tools they call and what it writes, in tokens. One that only talks needs
   * little; one that may prepare or manage something writes whole pages of a lesson.
   */
  talk: { steps: 8, toolCalls: 12, tokens: 1500 }, work: { steps: 40, toolCalls: 60, tokens: 40_000 },
  /** The text of a tool's answer, how long a run may take, and how often it is looked after. */
  toolChars: 24_000, runMs: 10 * minuteMs, runWatchMs: minuteMs / 2,
  /** What goes with a question: earlier turns with this much of each reply, and this much of the page. */
  historyTurns: 6, historyChars: 3000, contextChars: 16_000,
  replyChars: 30_000, sources: 48, contentChars: 1_000_000,
  /** A question said aloud: its length, and the speech clip that carries it. */
  spokenMs, spokenBytes: speechClipBytes(spokenMs),
  /**
   * A picture shown with a question. The browser makes it fit, which leaves handwriting readable, and every model request
   * of a run sends it again. Of earlier turns' pictures the latest `historyPictures` go along, and of those its tools
   * answered in the run the latest `toolPictures`: a page before and after it was corrected.
   */
  pictureBytes: 600 * kibibyte, historyPictures: 2, toolPictures: 2,
} as const

const id = z.uuid()
/** Where someone is as they ask. Any page without more to say of itself is its route's name. */
const assistantPlace = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('lecture'), learningId: id, lectureId: id, step: z.int().min(0) }),
  z.strictObject({ kind: z.literal('learning'), learningId: id }),
  z.strictObject({ kind: z.literal('course'), courseId: id }),
  z.strictObject({ kind: z.literal('material'), materialId: id }),
  z.strictObject({ kind: z.literal('attempt'), attemptId: id }),
  /** Something they prepare, or with no id the list of its kind. */
  z.strictObject({ kind: z.literal('preparing'), what: z.enum(['course', 'learning', 'lecture', 'practice_set', 'exam', 'material']), id: id.nullable() }),
  /** Someone or something they manage, or with no id the list of its kind. */
  z.strictObject({ kind: z.literal('managing'), what: z.enum(['person', 'group', 'role', 'request', 'settings', 'ai']), id: id.nullable() }),
  z.strictObject({ kind: z.literal('page'), page: z.string().regex(/^[a-z-]{1,40}$/) }),
])
export type AssistantPlace = z.infer<typeof assistantPlace>

/** What the assistant is to someone where they are: it sets how it speaks, never what it may do. */
const assistantJobs = ['tutor', 'coach', 'author', 'office', 'guide'] as const
export type AssistantJob = typeof assistantJobs[number]
const jobs = { lecture: 'tutor', learning: 'tutor', course: 'tutor', material: 'tutor', attempt: 'coach', preparing: 'author', managing: 'office', page: 'guide' } as const satisfies Record<AssistantPlace['kind'], AssistantJob>
export const assistantJob = ({ kind }: Pick<AssistantPlace, 'kind'>): AssistantJob => jobs[kind]

/** Who the assistant is for: the permission to have a lecture or an answer explained, there, and elsewhere either of them, or being one of those who write. */
export const assistantNeeds = {
  tutor: ['learning.explain'], coach: ['practice.explain'], author: ['content.read', 'learning.create'], office: ['members.read', 'groups.read', 'access.read', 'access.assign', 'settings.write'],
  guide: ['learning.explain', 'practice.explain', 'content.read', 'members.read'],
} as const satisfies Record<AssistantJob, readonly Permission[]>

/** `POST …/assistant/conversations/:id/turns`: a question, after the `previous` turns the page shows; the first makes the conversation. */
export const assistantQuestion = z.strictObject({
  id, previous: z.int().min(0), place: assistantPlace, question: z.string().trim().min(1).max(assistantLimits.questionChars),
  /** What on the page they point at, in its own words, such as a line of the board. */
  about: z.string().trim().min(1).max(assistantLimits.aboutChars).optional(),
  /** The picture they show with it, which they stored first (`PUT …/assistant/pictures/:id`). */
  picture: id.optional(),
  locale: z.string(),
})
export type AssistantQuestion = z.infer<typeof assistantQuestion>

/** `POST …/assistant/speech?locale=`: what someone said, for them to read over before they ask it; empty when nothing was heard. */
export interface AssistantSpeech { text: string }

export interface AssistantConversation { id: string; title: string; updatedAt: number }
export interface AssistantTurn {
  id: string
  index: number
  place: AssistantPlace
  question: string
  about: string | null
  /** The picture they showed with it (`GET …/assistant/pictures/:id`). */
  picture: string | null
  /** In Markdown; null once the person can no longer open something it rests on. */
  reply: string | null
  changes: AssistantChange[]
}

/** What a change does. Each is said in the person's language, with the names it carries. */
const assistantActs = [
  'created', 'changed', 'published', 'withdrew', 'gave_role', 'took_role', 'opened', 'closed', 'follows', 'refused', 'group_created', 'group_renamed', 'group_added', 'group_removed', 'settings_saved',
] as const
/**
 * Something the assistant did in a turn, or proposes. A draft is saved at once (`done`) and can be undone while it still is
 * as it was left. What others see or can reach waits (`waiting`) until the person carries it out or turns it down.
 */
export interface AssistantChange {
  id: string
  act: typeof assistantActs[number]
  state: 'done' | 'undone' | 'waiting' | 'declined'
  /** What it is about; null for what has no page, such as a section of the settings. */
  item: { kind: AssistantItemKind; id: string } | null
  /** Its name, and of whom and what else it speaks. */
  names: { item: string; who?: string; role?: { id: string; name: string }; until?: number | null; section?: string; before?: string; parts?: string[] }
  undo: boolean
}
export type AssistantItemKind = 'course' | 'learning' | 'module' | 'lecture' | 'practice_set' | 'exam' | 'material' | 'group' | 'person' | 'organization'
/** `GET …/assistant/conversations/:id`: a page of turns, oldest first, and where the page before it begins. */
export interface AssistantConversationPage {
  conversation: AssistantConversation; turns: AssistantTurn[]; before: number | null
  /** Another question is being answered in it, which a page may follow (`GET …/assistant/conversations/:id/run`). */
  running: boolean
}
/** `GET …/assistant/running`: the conversation someone is being answered in now, with its turns until then. It has none, and is in no list, before its first is kept. */
export interface AssistantRunning { conversation: string; turns: AssistantTurn[]; before: number | null }
/** What a run sends: what it was asked, which begins all that came before for a page that joins it, the reply as it is written, a new start when that text was not the reply, a tool it uses, and the turn once it is kept. */
export type AssistantEvent = { asked: Pick<AssistantTurn, 'id' | 'question' | 'about' | 'picture'> } | { text: string } | { restart: true } | { tool: string } | { change: AssistantChange } | { turn: AssistantTurn; conversation: AssistantConversation }
