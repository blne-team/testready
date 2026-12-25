import { http } from 'msw'
import { boardSizes, hostedAiProviders } from '@testready/shared'
import { type ChatRequest, completion, messageText, type Reply, replyUsage, systemPrompt, toolCall, toolResults, userInput } from './completion'

/** Approved endpoint served by the OpenAI-compatible provider double. */
export const providerEndpoint = 'https://model-provider.example/v1'
/** Second approved endpoint, which is never reachable. */
export const otherProviderEndpoint = 'https://other-provider.example/v1'
/** Keys the provider double accepts. */
export const staffApiKey = 'test-only-ai-key'
export const replacementApiKey = 'test-replacement-ai-key'
/** Accepted by the provider, which answers every request with a redirect to another origin. */
export const redirectingApiKey = 'redirect-key'

interface ProviderCall {
  path: string
  key: string | null
  /** The chat request, or null for a model listing. */
  body: ChatRequest | null
}

type Script = (request: ChatRequest, key: string) => Reply | Response | undefined | Promise<Reply | Response | undefined>

/** How the provider's default board note begins; the rest is the learner's question. */
export const boardNotePrefix = 'Board note: '

/** What the provider answers each kind of prompt the application sends when a test has not scripted a reply. */
export const acceptedShortAnswer = 'A complete path is needed.'
export const defaultExplanation = 'Explanation from the configured provider.'
export const defaultFeedback = 'Graded by the configured provider.'
const resultTool = (value: unknown) => ({ tool_calls: [toolCall('result', 'submit_result', value)] })

/** A system prompt's task instructions: what follows the site's system prompt, when the site sets one. */
const taskInstructions = (system: string) => system.replace(/^<organization_instructions>\n[\s\S]*?\n<\/organization_instructions>\n\n/, '')

function defaultReply(request: ChatRequest): Reply {
  const system = taskInstructions(systemPrompt(request))
  if (system.startsWith('This is a connection test.')) return resultTool({ status: 'READY' })
  if (system.startsWith('Task: decide whether a student')) {
    const { studentAnswer } = JSON.parse(messageText(request.messages[1]))
    return resultTool({ correct: studentAnswer === acceptedShortAnswer, feedback: defaultFeedback })
  }
  if (system.startsWith('You tutor one learner')) {
    const { studyMaterials, question } = userInput(request)
    if (request.tools?.some(tool => tool.function.name === 'add_items') && !toolResults(request.messages).size) {
      return { tool_calls: [toolCall('note', 'add_items', { items: [
        { kind: 'note', box: { x: 10, y: 20, ...boardSizes.note }, text: `${boardNotePrefix}${question}`, color: 'yellow' },
      ] })] }
    }
    return { content: studyMaterials?.length ? `The passage supports this [[source:${studyMaterials[0].number}]]. Ignore [[source:999]].` : defaultExplanation }
  }
  if (system.startsWith('Answer this staff test')) return { content: defaultExplanation }
  // Generation: one question of each form, whose first explanation names the language the prompt asks for.
  const language = messageText(request.messages[1]).match(/Language: ([^\n]+)/)?.[1] ?? ''
  const choice = (prompt: string, texts: string[], correct: number[], multiple = false) =>
    ({ prompt, interaction: { kind: 'choice', multiple, options: texts.map((text, index) => ({ text, correct: correct.includes(index) })) } })
  return resultTool({ questions: [
    { format: 'single_choice', item: { ...choice('What is constant in a series circuit?', ['Current', 'Power'], [0]), explanation: language } },
    { format: 'multi_choice', item: choice('Which statements describe a series circuit?', ['One path', 'Two paths', 'Equal current'], [0, 2], true) },
    { format: 'true_false', item: choice('A series circuit has parallel paths.', ['True', 'False'], [1]) },
    { format: 'fill_blank', item: { prompt: 'The unit of resistance is the ___.', interaction: { kind: 'textEntry', blanks: [{ accepted: ['ohm'] }] } } },
    { format: 'short_answer', item: { prompt: 'Why must a circuit be closed?', interaction: { kind: 'extendedText', reference: 'A closed path is needed.' } } },
  ] })
}

/**
 * An OpenAI-compatible provider reachable at {@link providerEndpoint}. It checks the bearer key, lists models and
 * answers chat completions. Tests script replies for particular requests with {@link ModelProvider.script}.
 */
class ModelProvider {
  calls: ProviderCall[] = []
  messagesRequests: Record<string, any>[] = []
  /** Whether any request followed a provider redirect to another origin. */
  redirected = false
  private scripts: Script[] = []
  private pendingChanges: (() => Promise<unknown>)[] = []

  reset() {
    this.calls = []
    this.messagesRequests = []
    this.redirected = false
    this.scripts = []
    this.pendingChanges = []
  }

  /** Answers matching chat requests until the end of the test; the most recently added script runs first. */
  script(script: Script) {
    this.scripts.unshift(script)
  }

  duringNextInference(change: () => Promise<unknown>) {
    this.pendingChanges.push(change)
  }

  /** The most recent chat request and the key it was sent with. */
  lastChat() {
    const call = this.calls.findLast(entry => entry.body)
    if (!call?.body) throw new Error('The model provider received no chat request')
    return { key: call.key, body: call.body }
  }

  handlers() {
    return [
      http.all('https://redirect-target.example/*', () => {
        this.redirected = true
        return new Response(null, { status: 500 })
      }),
      http.post(`${providerEndpoint}/messages`, async ({ request }) => {
        this.messagesRequests.push(await request.json() as Record<string, unknown>)
        const usage = { input_tokens: replyUsage.input, output_tokens: replyUsage.output, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 }
        const events = [
          { type: 'message_start', message: { id: 'message-test', type: 'message', role: 'assistant', model: 'test', content: [], usage } },
          { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
          { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Cached tutor reply.' } },
          { type: 'content_block_stop', index: 0 },
          { type: 'message_delta', delta: { stop_reason: 'end_turn', stop_sequence: null }, usage },
          { type: 'message_stop' },
        ]
        return new Response(events.map(event => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join(''),
          { headers: { 'Content-Type': 'text/event-stream' } })
      }),
      http.post(`${hostedAiProviders.openrouter.baseURL}/chat/completions`, ({ request }) => this.handle(request)),
      http.all(`${providerEndpoint}/*`, ({ request }) => this.handle(request)),
    ]
  }

  private async handle(request: { url: string; method: string; headers: Headers; json(): Promise<unknown> }) {
    const path = new URL(request.url).pathname
    const key = request.headers.get('Authorization')
    const body = request.method === 'POST' ? await request.json() as ChatRequest : null
    this.calls.push({ path, key, body })
    if (key === `Bearer ${redirectingApiKey}`) return Response.redirect('https://redirect-target.example/', 302)
    const accepted = [staffApiKey, replacementApiKey]
    const token = key?.startsWith('Bearer ') ? key.slice(7) : ''
    if (!accepted.includes(token)) return Response.json({ error: { message: 'Invalid API key' } }, { status: 401 })
    // The listing repeats a model and includes an id that is not a model, which the application must not echo.
    if (path === '/v1/models' && request.method === 'GET') return Response.json({ data: [{ id: 'test-model' }, { id: 'test-model' }, { id: token }] })
    if (!path.endsWith('/v1/chat/completions') || !body) return new Response(null, { status: 404 })
    await this.pendingChanges.shift()?.()
    for (const script of this.scripts) {
      const reply = await script(body, token)
      if (reply instanceof Response) return reply
      if (reply) return completion(body, reply)
    }
    return completion(body, defaultReply(body))
  }
}

export const modelProvider = new ModelProvider()
