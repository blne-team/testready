/** A message in the OpenAI Chat Completions format, as the request body sends it. */
export interface ChatMessage {
  role: string
  content: string | null | Array<{ type: string; text?: string; image_url?: { url: string } }>
  tool_call_id?: string
  reasoning_content?: string
}

export interface ChatRequest {
  model?: string
  stream?: boolean
  messages: ChatMessage[]
  tools?: Array<{ function: { name: string } }>
  [setting: string]: unknown
}

export interface ToolCall {
  id: string
  type: 'function'
  function: { name: string; arguments: string }
}

/** What a model double answers: text, tool calls, or both, plus provider-only reasoning; and why it stopped. */
export interface Reply {
  content?: string | null
  tool_calls?: ToolCall[]
  reasoning_content?: string
  finish_reason?: 'stop' | 'length' | 'tool_calls'
  omitUsage?: boolean
}

/** The tokens the model doubles report for every request. */
export const replyUsage = { input: 12, output: 8 } as const
/** The tokens one request counts toward the daily allowance. */
export const requestTokens = replyUsage.input + replyUsage.output

export const toolCall = (id: string, name: string, args: unknown = {}): ToolCall =>
  ({ id, type: 'function', function: { name, arguments: JSON.stringify(args) } })

/** Answers a chat completion request as JSON, or as Server-Sent Events when the request streams. */
export function completion(request: ChatRequest, { finish_reason, omitUsage, ...reply }: Reply) {
  const usage = omitUsage ? undefined : { prompt_tokens: replyUsage.input, completion_tokens: replyUsage.output, total_tokens: requestTokens }
  const finish = finish_reason ?? (reply.tool_calls?.length ? 'tool_calls' : 'stop')
  const meta = { id: 'chatcmpl-test', created: 0, model: request.model ?? 'test-model' }
  if (!request.stream) {
    const message = { role: 'assistant', content: null, ...reply }
    return Response.json({ ...meta, object: 'chat.completion', choices: [{ index: 0, message, finish_reason: finish }], usage })
  }
  const delta = { role: 'assistant', ...reply, ...(reply.tool_calls && { tool_calls: reply.tool_calls.map((call, index) => ({ index, ...call })) }) }
  const chunks = [{ choices: [{ index: 0, delta, finish_reason: null }] }, { choices: [{ index: 0, delta: {}, finish_reason: finish }], usage }]
  const events = chunks.map(chunk => `data: ${JSON.stringify({ ...meta, object: 'chat.completion.chunk', ...chunk })}\n\n`).join('')
  return new Response(`${events}data: [DONE]\n\n`, { headers: { 'Content-Type': 'text/event-stream' } })
}

/** The text of a message, whether it was sent as a string or as content parts. */
export function messageText(message: ChatMessage | undefined) {
  const content = message?.content
  if (typeof content === 'string') return content
  return content?.find(part => part.type === 'text')?.text ?? ''
}

/** Tool results the application sent back to the model, keyed by tool call id. */
export function toolResults(messages: ChatMessage[]): Map<string, any> {
  return new Map(messages.filter(message => message.role === 'tool').map(message => {
    const text = messageText(message)
    try {
      return [message.tool_call_id ?? '', JSON.parse(text)]
    } catch {
      return [message.tool_call_id ?? '', { error: text }]
    }
  }))
}

const contextBlock = /^<context>\n([^]*)\n<\/context>$/
const turnBlock = /^<turn_data>\n([^]*?)\n<\/turn_data>\n\n([^]*)$/

/** The learner's latest message: the last user message before any tool round. */
export function latestUserMessage(request: ChatRequest) {
  return request.messages.findLast(message => message.role === 'user')
}

/**
 * The structured input the application sent: the conversation context, this turn's data, and the learner's latest
 * message as `question`.
 */
export function userInput(request: ChatRequest): any {
  const users = request.messages.filter(message => message.role === 'user')
  const context = contextBlock.exec(messageText(users[0]))?.[1]
  const latest = messageText(users.at(-1))
  const turn = turnBlock.exec(latest)
  return { ...(context && users.length > 1 && JSON.parse(context)), ...(turn && JSON.parse(turn[1]!)), question: turn ? turn[2] : latest }
}

/** The earlier turns the application sent as messages, before the learner's latest message. */
export function historyTurns(request: ChatRequest) {
  const latest = request.messages.lastIndexOf(latestUserMessage(request)!)
  return request.messages.slice(1, latest).filter(message => !contextBlock.test(messageText(message)))
    .map(message => ({ role: message.role, text: messageText(message) }))
}

export function systemPrompt(request: ChatRequest) {
  return messageText(request.messages[0])
}
