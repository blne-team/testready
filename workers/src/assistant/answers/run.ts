import { Agent, type AgentMessage, type AgentTool, type AgentTurnDecision } from '@earendil-works/pi-agent-core'
import type { AssistantMessage, ImageContent, Message, UserMessage } from '@earendil-works/pi-ai'
import { aiUsageEstimate, assistantLimits, type AssistantEvent } from '@testready/shared'
import type { LearnerModel } from '../../ai/text/learner-model'
import { failedStop, modelTokenUsage } from '../../ai/text/model'
import { AiLimitError, AiProviderError } from '../../platform/web/http'

/** What a run did, for whoever looks into it: its model requests and tools, and for those who allow it, its words. */
export interface RunTrace {
  model: object
  rounds: { elapsedMs: number; inputTokens: number; outputTokens: number; status?: number; ok: boolean }[]
  tools: { name: string; ok: boolean; elapsedMs: number }[]
  /** How many of its replies were held back, since they gave away a question that waits for an answer. */
  withheld?: number
  content?: { instructions: string; page: object; question: string; steps: { text: string; calls: { name: string; input: unknown }[] }[] }
}

export interface RunInput {
  instructions: string
  /** Earlier turns, oldest first. */
  history: { question: string; picture?: ImageContent; reply: string }[]
  question: string
  /** What they show with the question. */
  picture?: ImageContent
  tools: AgentTool[]
  signal: AbortSignal
  /** Asked before each model request; throws to end the run. */
  mayGoOn: () => Promise<void>
  tell: (event: AssistantEvent) => void
  bounds: { steps: number; toolCalls: number; tokens: number }
}

const says = (text: string, picture?: ImageContent): UserMessage => ({ role: 'user', content: picture ? [{ type: 'text', text }, picture] : text, timestamp: Date.now() })
/** The characters of messages as an estimate counts them: a picture by what it costs, not by the length of its bytes. */
function charsOf(messages: readonly unknown[]) {
  let pictures = 0
  const text = JSON.stringify(messages, (_key, value: unknown) => {
    if (typeof value !== 'object' || value === null || !('type' in value) || value.type !== 'image') return value
    pictures++
    return null
  })
  return text.length + pictures * aiUsageEstimate.pictureTokens * aiUsageEstimate.charsPerToken
}
/** The conversation as the model gets it: of the pictures its tools answered only the latest, since each is paid for again with every request. */
function withLatestPictures(messages: AgentMessage[]) {
  let left: number = assistantLimits.toolPictures
  return [...messages].reverse().map(message => {
    if (message.role !== 'toolResult' || !message.content.some(part => part.type === 'image') || left-- > 0) return message
    return { ...message, content: [...message.content.filter(part => part.type !== 'image'), { type: 'text' as const, text: '(You no longer see this picture. Look again if you need it.)' }] }
  }).reverse()
}
const textOf = (message: AssistantMessage) => message.content.flatMap(part => part.type === 'text' ? [part.text] : []).join('')

/**
 * Answers one question. pi owns the conversation with the model and the tools; this bounds it: each request's tokens count
 * toward the person's allowance as it ends, the last request may call no tool, and a run without a reply throws why.
 */
export async function answer(learner: Pick<LearnerModel, 'hosted' | 'remaining' | 'record'>, { instructions, history, question, picture, tools, signal, mayGoOn, tell, bounds }: RunInput, trace: RunTrace): Promise<string> {
  const { hosted } = learner
  const messages: Message[] = history.flatMap(turn => [says(turn.question, turn.picture), {
    role: 'assistant', content: [{ type: 'text', text: turn.reply }], stopReason: 'stop', timestamp: Date.now(), api: hosted.model.api, provider: hosted.model.provider, model: hosted.model.id,
    usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
  }])
  let left = { output: bounds.tokens, today: learner.remaining }
  let [requests, calls] = [0, 0]
  let status: number | undefined
  let request: { began: number; budget: number; inputChars: () => number } | undefined
  let shown = false
  let reply: string | undefined
  /** The first error of a hook, which pi would turn into a failed message, and why the run ended without a reply. */
  let failure: unknown
  let ended: Error | undefined

  const spent = () => requests >= bounds.steps || left.output <= 0 || left.today <= 0
  const limitReached = () => new AiLimitError(left.today <= 0 ? 'ai_daily_limit' : 'tutor_reply_limit')
  const kept = <A extends unknown[], R>(run: (...args: A) => Promise<R>) => async (...args: A) => {
    try {
      return await run(...args)
    } catch (error) {
      failure ??= error
      throw error
    }
  }

  const agent = new Agent({
    initialState: { model: hosted.model, systemPrompt: instructions, tools, messages }, identity: { attribution: null }, toolExecution: 'sequential',
    streamFn(_model, context, options) {
      requests++
      status = undefined
      const budget = Math.min(hosted.limit, left.output, left.today)
      request = { began: Date.now(), budget, inputChars: () => charsOf(context.messages) }
      return hosted.stream(context, budget, { ...options, onResponse: response => { status = response.status } }, requests === bounds.steps || calls >= bounds.toolCalls ? 'none' : 'auto')
    },
    transformContext: async messages => withLatestPictures(messages),
    prepareRequest: kept(async () => {
      await mayGoOn()
      signal.throwIfAborted()
    }),
    beforeToolCall: async () => spent() || ++calls > bounds.toolCalls ? { block: true, reason: 'No more tools for this answer. Answer with what you have.' } : undefined,
    finishTurn: kept(async ({ message, toolResults }): Promise<AgentTurnDecision | undefined> => {
      const text = textOf(message)
      trace.content?.steps.push({ text, calls: message.content.flatMap(part => part.type === 'toolCall' ? [{ name: part.name, input: part.arguments }] : []) })
      if (signal.aborted) return { action: 'end' }
      if (failedStop(message)) ended = message.stopReason === 'length' ? limitReached() : new AiProviderError(status)
      else if (message.stopReason === 'stop' && !toolResults.length) reply = text.trim()
      else if (spent()) ended = limitReached()
      else return
      return { action: 'end' }
    }),
  })
  agent.subscribe(kept(async event => {
    if (event.type === 'message_update' && event.assistantMessageEvent.type === 'text_delta') {
      shown = true
      tell({ text: event.assistantMessageEvent.delta })
    }
    if (event.type === 'message_end' && event.message.role === 'assistant' && request) {
      const { began, budget, inputChars } = request
      request = undefined
      const usage = modelTokenUsage(event.message.usage, inputChars, () => JSON.stringify(event.message.content).length, budget)
      trace.rounds.push({ elapsedMs: Date.now() - began, ...usage, status, ok: !failedStop(event.message) })
      left = { output: left.output - usage.outputTokens, today: await learner.record(usage.inputTokens + usage.outputTokens) }
      // What it said before it reached for a tool was not the reply.
      if (event.message.stopReason === 'toolUse' && shown) {
        shown = false
        tell({ restart: true })
      }
    }
    if (event.type === 'tool_execution_start') tell({ tool: event.toolName })
    if (event.type === 'tool_execution_end') trace.tools.push({ name: event.toolName, ok: !event.isError, elapsedMs: Math.round(event.durationMs ?? 0) })
  }))

  const abort = () => agent.abort()
  signal.addEventListener('abort', abort, { once: true })
  try {
    signal.throwIfAborted()
    await agent.prompt(says(question, picture)).catch(error => { failure ??= error })
  } finally {
    signal.removeEventListener('abort', abort)
  }
  signal.throwIfAborted()
  if (failure) throw failure
  if (!reply) throw ended ?? new AiProviderError(status)
  return reply
}
