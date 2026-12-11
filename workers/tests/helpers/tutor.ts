import { tutorImageDataLimit } from '@testready/shared'
import { api, call, json } from './api'
import { type ChatRequest, historyTurns, latestUserMessage, type Reply, toolCall, toolResults, userInput } from './completion'
import { modelProvider } from './model-provider'

export { tutorImageDataLimit }

/** A one-pixel PNG, the smallest raster image the tutor accepts. */
export const tutorImage = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl2b00AAAAASUVORK5CYII='

export const searchQuestion = { query: 'series circuit', locale: 'en' }

/** Asks the search tutor and returns the reply. */
export async function askSearchTutor(cookie: string, body: object = searchQuestion) {
  return json(await call(`${api}/tools/explain`, { cookie, method: 'POST', body }))
}

export const explainSearch = (cookie: string, body: object = searchQuestion) => call(`${api}/tools/explain`, { cookie, method: 'POST', body })

/** Asks the practice tutor about an answered question of an attempt. */
export const explainPractice = (cookie: string, attemptPath: string, questionId: string, followUp?: object, image?: string) =>
  call(`${attemptPath}/explain`, { cookie, method: 'POST', body: { questionId, locale: 'en', followUp, image } })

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
