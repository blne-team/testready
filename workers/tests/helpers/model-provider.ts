import { http } from 'msw'
import { hostedAiProviders } from '@testready/shared'
import { type ChatRequest, completion, messageText, type Reply, systemPrompt, toolCall } from './completion'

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

/** The short answer the provider marks right when a test has not scripted a reply, and what it says of any. */
export const acceptedShortAnswer = 'A complete path is needed.'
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
  throw new Error(`No test scripted an answer to: ${system.slice(0, 80)}`)
}

/**
 * An OpenAI-compatible provider reachable at {@link providerEndpoint}. It checks the bearer key, lists models and
 * answers chat completions. Tests script replies for particular requests with {@link ModelProvider.script}.
 */
class ModelProvider {
  calls: ProviderCall[] = []
  /** Whether any request followed a provider redirect to another origin. */
  redirected = false
  private scripts: Script[] = []
  private pendingChanges: (() => Promise<unknown>)[] = []

  reset() {
    this.calls = []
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
      http.post(`${hostedAiProviders.openrouter.baseURL}/chat/completions`, ({ request }) => this.handle(request)),
      http.all(`${hostedAiProviders.nvidia.baseURL}/*`, ({ request }) => this.handle(request)),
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
