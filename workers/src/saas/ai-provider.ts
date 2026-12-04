import { hostedAiMaxTokens, type HostedAiSettings } from '../../../packages/shared/src/saas'
import { buildAiChatOptions, decodeAiChatText, type AIChatInput, type ChatCompletion } from '../ai'
import type { ChatMessage } from '../types'
import { decodeTutorCompletion, tutorTokenUsage, type TutorCompletion, type TutorCompletionInput } from './tutor-completion'

export const hostedAiModelId = /^[a-z0-9@._:/+~-]{1,200}$/i

export function hostedChatInput(input: AIChatInput, settings: HostedAiSettings): AIChatInput {
  return {
    ...input,
    model: settings.model,
    maxTokens: settings.maxTokens ?? input.maxTokens,
    tokenLimit: hostedAiMaxTokens,
    temperature: settings.temperature ?? undefined,
    omitTemperature: settings.temperature === null,
    topP: settings.topP ?? undefined,
    reasoningEffort: settings.reasoningEffort ?? undefined,
  }
}

export class AiProviderError extends Error {
  constructor(readonly status?: number) {
    super('AI provider request failed')
  }
}

function tutorOptions(input: TutorCompletionInput, settings: HostedAiSettings) {
  const options = buildAiChatOptions(hostedChatInput(input, settings))
  const [system, user] = options.messages as [ChatMessage, ChatMessage]
  if (input.image) {
    options.messages = [system, {
      role: 'user',
      content: [{ type: 'text', text: user.content }, { type: 'image_url', image_url: { url: input.image } }],
    }]
  }
  if (input.tools?.length) options.tools = input.tools
  if (input.toolMessages?.length) {
    options.messages = [...options.messages as unknown[], ...input.toolMessages]
  }
  return options
}

export function workersTutor(ai: Ai, settings: HostedAiSettings): TutorCompletion {
  return async input => {
    const started = Date.now()
    try {
      const result = await ai.run(settings.model as Parameters<Ai['run']>[0], tutorOptions(input, settings))
      const turn = decodeTutorCompletion(result)
      if (!turn.calls.length && !turn.reply.explanation && !turn.reply.images?.length) {
        const text = await decodeAiChatText(result)
        if (typeof text !== 'string') throw new AiProviderError()
        turn.reply.explanation = text
      }
      input.observeAttempt?.({ elapsedMs: Date.now() - started, outcome: 'ok', ...tutorTokenUsage(result) })
      return turn
    } catch (error) {
      const message = error instanceof Error ? error.message : ''
      const unsupportedTools = input.tools?.length && /(?:tool|function call).*(?:unsupported|not supported)|(?:unsupported|not supported).*(?:tool|function call)/i.test(message)
      const unsupportedImage = input.image && /7003|(?:image|vision|multimodal).*(?:unsupported|not supported|invalid)|(?:unsupported|not supported|invalid).*(?:image|vision|multimodal)/i.test(message)
      const status = unsupportedTools ? 400 : unsupportedImage ? 422 : undefined
      input.observeAttempt?.({ elapsedMs: Date.now() - started, outcome: 'error', status })
      throw new AiProviderError(status)
    }
  }
}

export class OpenAiProvider {
  constructor(private readonly endpoint: string, private readonly apiKey: string) {}

  private async request(path: string, signal: AbortSignal, body?: unknown) {
    const response = await fetch(`${this.endpoint}/${path}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: {
        Authorization: `Bearer ${this.apiKey}`,
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      redirect: 'manual',
      cache: 'no-store',
      signal,
    }).catch(() => { throw new AiProviderError() })
    if (!response.ok) {
      await response.body?.cancel()
      throw new AiProviderError(response.status)
    }
    return response.json().catch(() => { throw new AiProviderError() })
  }

  async models() {
    const result = await this.request('models', AbortSignal.timeout(15_000)) as { data?: unknown }
    if (!Array.isArray(result?.data)) throw new AiProviderError()
    const models = new Set<string>()
    for (const entry of result.data) {
      const id = entry?.id
      if (typeof id === 'string' && hostedAiModelId.test(id) && !id.includes(this.apiKey)) models.add(id)
      if (models.size === 250) break
    }
    return [...models].sort()
  }

  chat(settings: HostedAiSettings): ChatCompletion {
    return async input => {
      const options = buildAiChatOptions(hostedChatInput(input, settings))
      const result = await this.complete(options, settings) as { choices?: { message?: { content?: unknown } }[] }
      const content = result?.choices?.[0]?.message?.content
      if (typeof content !== 'string' || !content.trim()) throw new AiProviderError()
      return content
    }
  }

  tutor(settings: HostedAiSettings): TutorCompletion {
    return async input => decodeTutorCompletion(await this.complete(tutorOptions(input, settings), settings, input.observeAttempt))
  }

  private async complete(options: Record<string, unknown>, settings: HostedAiSettings, observeAttempt?: TutorCompletionInput['observeAttempt']) {
    if (settings.tokenParameter === 'max_completion_tokens') {
      options.max_completion_tokens = options.max_tokens
      delete options.max_tokens
    }
    if (this.endpoint === 'https://openrouter.ai/api/v1' && settings.reasoningEffort) {
      options.reasoning = { effort: settings.reasoningEffort }
      delete options.reasoning_effort
    }

    const deadline = AbortSignal.timeout(60_000)
    for (let attempt = 0; ; attempt++) {
      const started = Date.now()
      const signal = AbortSignal.any([deadline, AbortSignal.timeout(settings.timeoutSeconds * 1000)])
      try {
        const result = await this.request('chat/completions', signal, { ...options, model: settings.model })
        observeAttempt?.({ elapsedMs: Date.now() - started, outcome: 'ok', ...tutorTokenUsage(result) })
        return result
      } catch (error) {
        observeAttempt?.({ elapsedMs: Date.now() - started, outcome: 'error', status: error instanceof AiProviderError ? error.status : undefined })
        if (attempt >= settings.retries || deadline.aborted || !(error instanceof AiProviderError) ||
            ![429, 502, 503, 504].includes(error.status ?? 0)) throw error
        await new Promise(resolve => setTimeout(resolve, 500 * (attempt + 1)))
      }
    }
  }
}
