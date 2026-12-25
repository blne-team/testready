import { z } from 'zod'
import { minuteMs } from './limits.ts'
import type { Permission } from './permissions.ts'

/**
 * The assistant on every page (design/platform/assistant.md): what a person asks it, where, and what it answers. A
 * conversation belongs to the person and goes with them from page to page, so each of its turns says where it was asked.
 */
export const assistantLimits = {
  /** What a person asks, and what they point at as they ask. */
  questionChars: 2000, aboutChars: 500,
  titleChars: 80, conversations: 500, turns: 100, conversationPage: 24, turnPage: 20,
  /** How a run is bounded: model requests, the tools they call, the text of a tool's answer, and its time. */
  steps: 8, toolCalls: 12, toolChars: 24_000, replyTokens: 1500, runMs: 5 * minuteMs,
  /** What goes with a question: earlier turns with this much of each reply, and this much of the page. */
  historyTurns: 6, historyChars: 3000, contextChars: 16_000,
  replyChars: 30_000, sources: 48, contentChars: 1_000_000,
} as const

const id = z.uuid()
/** Where someone is as they ask. Any page without more to say of itself is its route's name. */
export const assistantPlace = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('lecture'), learningId: id, lectureId: id, step: z.int().min(0) }),
  z.strictObject({ kind: z.literal('learning'), learningId: id }),
  z.strictObject({ kind: z.literal('course'), courseId: id }),
  z.strictObject({ kind: z.literal('material'), materialId: id }),
  z.strictObject({ kind: z.literal('attempt'), attemptId: id }),
  z.strictObject({ kind: z.literal('page'), page: z.string().regex(/^[a-z-]{1,40}$/) }),
])
export type AssistantPlace = z.infer<typeof assistantPlace>

/** What the assistant is to someone where they are: it sets how it speaks, never what it may do. */
export const assistantJobs = ['tutor', 'coach', 'guide'] as const
export type AssistantJob = typeof assistantJobs[number]
const jobs = { lecture: 'tutor', learning: 'tutor', course: 'tutor', material: 'tutor', attempt: 'coach', page: 'guide' } as const satisfies Record<AssistantPlace['kind'], AssistantJob>
export const assistantJob = ({ kind }: Pick<AssistantPlace, 'kind'>): AssistantJob => jobs[kind]

/** Who the assistant is for: the permission to have a lecture or an answer explained, there, and elsewhere either of them, or being one of those who write. */
export const assistantNeeds = { tutor: ['learning.explain'], coach: ['practice.explain'], guide: ['learning.explain', 'practice.explain', 'content.read'] } as const satisfies Record<AssistantJob, readonly Permission[]>

/** `POST …/assistant/conversations/:id/turns`: a question, after the `previous` turns the page shows; the first makes the conversation. */
export const assistantQuestion = z.strictObject({
  id, previous: z.int().min(0), place: assistantPlace, question: z.string().trim().min(1).max(assistantLimits.questionChars),
  /** What on the page they point at, in its own words, such as a line of the board. */
  about: z.string().trim().min(1).max(assistantLimits.aboutChars).optional(),
  locale: z.string(),
})
export type AssistantQuestion = z.infer<typeof assistantQuestion>

export interface AssistantConversation { id: string; title: string; updatedAt: number }
export interface AssistantTurn {
  id: string
  index: number
  place: AssistantPlace
  question: string
  about: string | null
  /** In Markdown; null once the person can no longer open something it rests on. */
  reply: string | null
}
/** `GET …/assistant/conversations/:id`: a page of turns, oldest first, and where the page before it begins. */
export interface AssistantConversationPage { conversation: AssistantConversation; turns: AssistantTurn[]; before: number | null }
/** What a run sends: the reply as it is written, a new start when that text was not the reply, a tool it uses, and the turn once it is kept. */
export type AssistantEvent = { text: string } | { restart: true } | { tool: string } | { turn: AssistantTurn; conversation: AssistantConversation }
