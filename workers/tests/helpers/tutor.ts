import { env } from 'cloudflare:workers'
import { newId, tutorImageDataLimit, type TutorBoardState, type TutorKind } from '@testready/shared'
import { api, call, type CallOptions, json, rawCall } from './api'
import { type ChatRequest, historyTurns, latestUserMessage, type Reply, toolCall, toolResults, userInput } from './completion'
import { modelProvider } from './model-provider'

export { tutorImageDataLimit }

/** A one-pixel PNG, the smallest raster image the tutor accepts. */
export const tutorImage = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl2b00AAAAASUVORK5CYII='

export const conversationsPath = `${api}/tutor/conversations`
export const conversationPath = (id: string) => `${conversationsPath}/${id}`

/** Where a recorded turn's conversation continues: the conversation and the turn's index. */
export interface TurnRef { conversationId: string; index: number }

/** A learning conversation's place: its learning, and a lecture or one of the learner's boards. */
type LearningPlace = { learningId: string; lectureId?: string; boardId?: string }

/**
 * The board state a question about a lecture or one of the learner's boards sends when a test names none: on a lecture,
 * its published lesson before its first step; on a board, nothing selected. A question about the learning sends none.
 */
async function boardAtStart(place: LearningPlace | null): Promise<TutorBoardState | undefined> {
  if (place?.boardId) return { pageSpots: [], selection: [] }
  if (!place?.lectureId) return undefined
  const lecture = await env.DB.prepare('SELECT published_revision AS revision FROM learning_lectures WHERE id = ?').bind(place.lectureId)
    .first<{ revision: number | null }>()
  return { lesson: { revision: lecture?.revision ?? 0, step: 0, boxes: [] }, pageSpots: [], selection: [] }
}

/** The place of a recorded learning conversation, as its first question named it; null before it exists. */
const conversationPlace = (id: string) => env.DB.prepare(`SELECT learning_id AS learningId, lecture_id AS lectureId, board_id AS boardId
  FROM tutor_conversations WHERE id = ?`).bind(id).first<LearningPlace>()

/**
 * Asks in a tutor conversation, the one way tests post a turn, and answers the recorded turn once its stream settles
 * ({@link streamTutor} answers the stream itself). `at` is the turn the question follows, or the id of the conversation its
 * first question creates (a new id by default); `body.previous` overrides the index of the last turn the client has seen. A
 * first question (`previous` 0) names the conversation's `place`. A learning question sends the board state of its place
 * before anything happened on it (`boardAtStart`) unless `body` names `board`.
 */
export const askTutor = async (cookie: string, body: TurnBody, at?: TurnRef | string) => call(...await turnRequest(cookie, body, at))

/** Asks as {@link askTutor} does, and answers the tutor's event stream as the Worker sends it. */
export const streamTutor = async (cookie: string, body: TurnBody, at?: TurnRef | string) => rawCall(...await turnRequest(cookie, body, at))

type TurnBody = { kind: TutorKind; place?: object; previous?: number; [field: string]: unknown }

async function turnRequest(cookie: string, body: TurnBody, at: TurnRef | string = newId()): Promise<[string, CallOptions]> {
  const { place, ...rest } = body
  const conversationId = typeof at === 'string' ? at : at.conversationId
  const previous = rest.previous ?? (typeof at === 'string' ? 0 : at.index)
  const board = body.kind !== 'learning' || 'board' in rest ? {}
    : { board: await boardAtStart(previous === 0 ? (place as LearningPlace | undefined) ?? null : await conversationPlace(conversationId)) }
  return [`${conversationPath(conversationId)}/turns`, {
    cookie, method: 'POST',
    body: { locale: 'en', submissionId: newId(), ...(previous === 0 && { place: place ?? {} }), ...board, ...rest, previous },
  }]
}

/**
 * A recorded turn as tests read it: its reply, the turn's id (`turnId`), where its conversation continues (`after`), and
 * the result's turn, conversation (on a first turn) and Search matches. `conversationId` names a follow-up's conversation.
 */
export async function turnReply(response: Response | Promise<Response>, conversationId?: string) {
  const result = await json(await response)
  return {
    ...result.turn.reply, turnId: result.turn.id as string, turn: result.turn, conversation: result.conversation, matches: result.matches,
    after: { conversationId: result.conversation?.id ?? conversationId, index: result.turn.index } as TurnRef,
  }
}

export const searchQuestion = { kind: 'search', question: 'series circuit' } as const

/** Asks the search tutor: a new conversation, or a follow-up of `after`. */
export const explainSearch = (cookie: string, body: Record<string, unknown> = {}, after?: TurnRef) =>
  askTutor(cookie, { ...searchQuestion, ...body }, after)

/** Asks the search tutor and returns the reply. */
export const askSearchTutor = (cookie: string, body: Record<string, unknown> = {}, after?: TurnRef) =>
  turnReply(explainSearch(cookie, body, after), after?.conversationId)

/** The Practice place of an answered question of the attempt at `attemptPath`. */
export const practicePlace = (attemptPath: string, questionId: string) => ({ attemptId: attemptPath.split('/').at(-1)!, questionId })

/** Asks the practice tutor about an answered question of an attempt: its first explanation, or a follow-up of a turn. */
export const explainPractice = (cookie: string, attemptPath: string, questionId: string, followUp?: { after: TurnRef; question: string }, image?: string) =>
  askTutor(cookie, { kind: 'practice', place: practicePlace(attemptPath, questionId), ...(followUp && { question: followUp.question }), image }, followUp?.after)

/** Asks the practice tutor and returns the reply. */
export const askPracticeTutor = (cookie: string, attemptPath: string, questionId: string, followUp?: { after: TurnRef; question: string }, image?: string) =>
  turnReply(explainPractice(cookie, attemptPath, questionId, followUp, image), followUp?.after.conversationId)

/** The newest Practice conversation about a question, as a page of its turns; null when there is none. */
export async function practiceConversation(cookie: string, attemptPath: string, questionId: string) {
  const { conversations } = await json(await call(`${conversationsPath}?${new URLSearchParams({ kind: 'practice', ...practicePlace(attemptPath, questionId) })}`, { cookie }))
  return conversations.length ? json(await call(conversationPath(conversations[0].id), { cookie })) : null
}

/** Shares a turn with the site owner. */
export const reportTurn = (cookie: string, turnId: string) => call(`${api}/tutor/turns/${turnId}/report`, { cookie, method: 'POST', body: { share: true } })

/** The follow-up message of a tutor request, whichever tutor sent it: the latest message after earlier turns. */
export const followUpMessage = (request: ChatRequest): string | undefined => historyTurns(request).length ? userInput(request).question : undefined

/** Text that has the tutor call `calculate`, `search_catalog` and an unknown tool before answering with a code block. */
export const toolRequest = 'Verify this calculation and find an example.'

/**
 * Scripts the provider to call tools for {@link toolRequest} and answer once their results are back.
 * The catalog search adds `searchFor`, so it finds a test's own questions on a catalog other tests share; `beforeAnswer`
 * runs after the tools and before the final answer.
 */
export function scriptToolUse({ searchFor = '', beforeAnswer }: { searchFor?: string; beforeAnswer?: () => Promise<unknown> } = {}) {
  modelProvider.script(async request => {
    if (followUpMessage(request) !== toolRequest) return undefined
    if (request.tools && !toolResults(request.messages).size) {
      return { reasoning_content: 'Provider-only reasoning.', tool_calls: [
        toolCall('math', 'calculate', { operation: 'divide', left: 24, right: 8 }),
        toolCall('related', 'search_catalog', { query: `Why must a circuit be closed? ${searchFor}`.trim() }),
        toolCall('unknown', 'unavailable_tool'),
      ] }
    }
    await beforeAnswer?.()
    return { content: 'The answer is 3 A.\n\n~~~python\nvoltage = 24\ncurrent = voltage / 8\n~~~' }
  })
}

/** Scripts the provider to reject requests that offer tools, as a model without tool calling does. */
export function scriptModelWithoutTools(message = 'Model without tool calling') {
  modelProvider.script(request => followUpMessage(request) === message && request.tools ? new Response(null, { status: 400 }) : undefined)
}

/** Scripts the provider to call `tool` for `when` requests, then answer from its result with `answer`. */
export function scriptTool(when: (request: ChatRequest) => boolean, tool: string, args: object, answer: (result: any) => Reply) {
  modelProvider.script(request => {
    if (!when(request)) return undefined
    const result = toolResults(request.messages).get(tool)
    if (result) return answer(result)
    return request.tools?.some(entry => entry.function.name === tool) ? { tool_calls: [toolCall(tool, tool, args)] } : undefined
  })
}

/** The content of the learner's latest message, as text or as parts when it carries data or an attachment. */
export const contentParts = (request: ChatRequest) => latestUserMessage(request)!.content

/** Everything the application sent the model, as text. */
export const requestText = (request: ChatRequest) => JSON.stringify(request.messages)
