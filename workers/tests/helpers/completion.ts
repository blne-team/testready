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

/** What a model double answers: text, tool calls, or both, plus provider-only reasoning. */
export interface Reply {
  content?: string | null
  tool_calls?: ToolCall[]
  reasoning_content?: string
}

export const toolCall = (id: string, name: string, args: unknown = {}): ToolCall =>
  ({ id, type: 'function', function: { name, arguments: JSON.stringify(args) } })

/** Answers a chat completion request as JSON, or as Server-Sent Events when the request streams. */
export function completion(request: ChatRequest, reply: Reply) {
  const usage = { prompt_tokens: 12, completion_tokens: 8, total_tokens: 20 }
  const finish = reply.tool_calls?.length ? 'tool_calls' : 'stop'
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

/** The structured input the application serialized into the user message. */
export function userInput(request: ChatRequest): any {
  return JSON.parse(messageText(request.messages[1]))
}

export function systemPrompt(request: ChatRequest) {
  return messageText(request.messages[0])
}
