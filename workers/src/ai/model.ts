import { createAnthropic } from '@ai-sdk/anthropic'
import { createDeepSeek } from '@ai-sdk/deepseek'
import { createGoogleGenerativeAI } from '@ai-sdk/google'
import { createOpenAI } from '@ai-sdk/openai'
import { createOpenAICompatible } from '@ai-sdk/openai-compatible'
import { createOpenRouter } from '@openrouter/ai-sdk-provider'
import { createAI } from 'agents/models/ai-sdk'
import type { ProviderOptions } from '@ai-sdk/provider-utils'
import { APICallError, generateText, Output, type GeneratedFile, type LanguageModel, type LanguageModelUsage } from 'ai'
import type { z } from 'zod'
import { aiCapabilityLimits, aiUsageEstimate, hostedAiMaxTokens, tutorImageSource, tutorLimits, type ExternalAiProvider, type HostedAiSettings, type TutorImage } from '@testready/shared'

export const hostedAiModelId = /^[a-z0-9@._:/+~-]{1,200}$/i

export class AiProviderError extends Error {
  constructor(readonly status?: number) {
    super('AI provider request failed')
  }
}

export type AiConnection =
  | { provider: 'workers-ai'; binding: Ai }
  | { provider: ExternalAiProvider; endpoint: string; apiKey: string }

/** A model selected by a hosted AI profile, with the request settings that profile applies to every call. */
export interface HostedModel {
  model: LanguageModel
  /**
   * Message-level provider options that end a cacheable prompt prefix, for providers whose adapter caches only at
   * explicit breakpoints. Providers that cache prefixes automatically need none.
   */
  cacheBreakpoint?: ProviderOptions
  /** Request settings for a task with a budget of `maxTokens` output tokens; the profile's token cap lowers it. */
  settings(maxTokens: number): {
    maxOutputTokens: number
    temperature?: number
    topP?: number
    reasoning?: HostedAiSettings['reasoningEffort'] & {}
    maxRetries: number
    timeout: { totalMs: number; stepMs: number }
  }
}

/** Upper bound for one model request, including tool rounds, regardless of the profile's per-step timeout. */
const requestTimeoutMs = 60_000

// Approved endpoints are exact base URLs, so a provider redirect is a failure rather than a new destination.
export const guardedFetch: typeof fetch = (input, init) => fetch(input, { ...init, redirect: 'manual', cache: 'no-store' })

type External = { baseURL: string; apiKey: string }
/** Anthropic requires an explicit API version on direct HTTP calls such as model listing. */
const anthropicApiVersion = '2023-06-01'
const bearer = (apiKey: string) => ({ Authorization: `Bearer ${apiKey}` })
const listedIds = (body: unknown) => ((body as { data?: { id?: unknown }[] })?.data ?? []).map(entry => entry?.id)

/**
 * Official AI SDK adapter per provider, how that provider lists the models a key can use, and where its adapter takes a
 * prompt-cache breakpoint. OpenAI, Google and DeepSeek cache repeated prompt prefixes automatically.
 */
const providers: Record<ExternalAiProvider, {
  model(connection: External, modelId: string): LanguageModel
  models: { headers(apiKey: string): Record<string, string>; ids(body: unknown): unknown[] }
  cacheBreakpoint?: ProviderOptions
}> = {
  openai: {
    model: ({ baseURL, apiKey }, id) => createOpenAI({ baseURL, apiKey, fetch: guardedFetch })(id),
    models: { headers: bearer, ids: listedIds },
  },
  anthropic: {
    model: ({ baseURL, apiKey }, id) => createAnthropic({ baseURL, apiKey, fetch: guardedFetch })(id),
    models: { headers: apiKey => ({ 'x-api-key': apiKey, 'anthropic-version': anthropicApiVersion }), ids: listedIds },
    cacheBreakpoint: { anthropic: { cacheControl: { type: 'ephemeral' } } },
  },
  google: {
    model: ({ baseURL, apiKey }, id) => createGoogleGenerativeAI({ baseURL, apiKey, fetch: guardedFetch })(id),
    models: {
      headers: apiKey => ({ 'x-goog-api-key': apiKey }),
      ids: body => ((body as { models?: { name?: unknown }[] })?.models ?? [])
        .map(entry => typeof entry?.name === 'string' ? entry.name.replace(/^models\//, '') : undefined),
    },
  },
  deepseek: {
    model: ({ baseURL, apiKey }, id) => createDeepSeek({ baseURL, apiKey, fetch: guardedFetch })(id),
    models: { headers: bearer, ids: listedIds },
  },
  openrouter: {
    model: ({ baseURL, apiKey }, id) => createOpenRouter({ baseURL, apiKey, fetch: guardedFetch })(id),
    models: { headers: bearer, ids: listedIds },
    // OpenRouter passes the breakpoint to models that cache explicitly, such as Anthropic's, and ignores it otherwise.
    cacheBreakpoint: { openrouter: { cacheControl: { type: 'ephemeral' } } },
  },
  'openai-compatible': {
    model: ({ baseURL, apiKey }, id) => createOpenAICompatible({ name: 'openai-compatible', baseURL, apiKey, includeUsage: true, fetch: guardedFetch })(id),
    models: { headers: bearer, ids: listedIds },
  },
}

/** Generated images a model returned with its answer, as validated inline tutor images. */
export function replyImages(files: readonly GeneratedFile[] | undefined): TutorImage[] | undefined {
  const images: TutorImage[] = []
  for (const file of files ?? []) {
    if (images.length >= tutorLimits.modelImages || !file.mediaType.startsWith('image/')) continue
    const source = tutorImageSource(`data:${file.mediaType};base64,${file.base64}`)
    if (source?.kind === 'inline' && !images.some(image => image.src === source.src)) images.push({ src: source.src })
  }
  return images.length ? images : undefined
}

export function hostedModel(connection: AiConnection, settings: HostedAiSettings): HostedModel {
  let model: LanguageModel
  try {
    model = connection.provider === 'workers-ai'
      ? createAI({ binding: connection.binding }).languageModel(settings.model)
      : providers[connection.provider].model({ baseURL: connection.endpoint, apiKey: connection.apiKey }, settings.model)
  } catch {
    // Adapters validate model ids up front; an id the provider cannot serve is a settings error.
    throw new AiProviderError(400)
  }
  return {
    model,
    cacheBreakpoint: connection.provider === 'workers-ai' ? undefined : providers[connection.provider].cacheBreakpoint,
    settings: maxTokens => ({
      maxOutputTokens: Math.max(1, Math.min(maxTokens, settings.maxTokens ?? hostedAiMaxTokens)),
      temperature: settings.temperature ?? undefined,
      topP: settings.topP ?? undefined,
      reasoning: settings.reasoningEffort ?? undefined,
      maxRetries: settings.retries,
      timeout: { totalMs: requestTimeoutMs, stepMs: settings.timeoutSeconds * 1000 },
    }),
  }
}

export function providerStatus(error: unknown): number | undefined {
  if (error instanceof AiProviderError) return error.status
  if (APICallError.isInstance(error)) return error.statusCode
  const cause = (error as { cause?: unknown; lastError?: unknown } | null)
  return cause && (cause.lastError ?? cause.cause) ? providerStatus(cause.lastError ?? cause.cause) : undefined
}

export interface TextRequest {
  system: string
  prompt: string
  maxTokens?: number
}

/** Output budget of a one-shot call that names none. */
const defaultTaskTokens = 8192

/** Preserve provider counts and estimate the missing portions. Measure characters only when needed. */
export function modelTokenUsage(usage: LanguageModelUsage, inputChars: () => number, outputChars: () => number, maxOutputTokens: number) {
  const estimate = (chars: number, cap: number) => Math.min(cap, Math.ceil(chars / aiUsageEstimate.charsPerToken))
  return {
    inputTokens: usage.inputTokens ?? estimate(inputChars(), aiUsageEstimate.maxInputTokens),
    outputTokens: usage.outputTokens ?? estimate(outputChars(), maxOutputTokens),
  }
}

/** One-shot model calls for generation, grading, staff previews and connection tests. */
export interface TextCompletion {
  text(request: TextRequest, onUsage?: (tokens: number) => Promise<void>): Promise<string>
  /** Structured output validated against `schema`; output that does not match is a provider failure. */
  object<T>(request: TextRequest & { schema: z.ZodType<T> }): Promise<T>
}

export function textCompletion(hosted: HostedModel): TextCompletion {
  const failed = (error: unknown): never => { throw new AiProviderError(providerStatus(error)) }
  return {
    async text({ system, prompt, maxTokens = defaultTaskTokens }, onUsage) {
      const settings = hosted.settings(maxTokens)
      const result = await generateText({ model: hosted.model, instructions: system, prompt, ...settings }).catch(failed)
      if (onUsage) {
        const { inputTokens, outputTokens } = modelTokenUsage(result.usage, () => system.length + prompt.length,
          () => result.text.length + (result.reasoningText?.length ?? 0), settings.maxOutputTokens)
        await onUsage(inputTokens + outputTokens)
      }
      if (!result.text.trim()) throw new AiProviderError()
      return result.text
    },
    async object({ system, prompt, maxTokens = defaultTaskTokens, schema }) {
      try {
        const result = await generateText({
          model: hosted.model, instructions: system, prompt, output: Output.object({ schema }), ...hosted.settings(maxTokens),
        })
        // `output` is a getter that throws NoOutputGeneratedError when the model stops before valid output, for example at
        // its token limit; that is a provider failure like any other.
        return result.output
      } catch (error) {
        return failed(error)
      }
    },
  }
}

export async function listModels(provider: ExternalAiProvider, endpoint: string, apiKey: string) {
  const { headers, ids } = providers[provider].models
  const response = await guardedFetch(`${endpoint}/models`, { headers: headers(apiKey), signal: AbortSignal.timeout(aiCapabilityLimits.modelListMs) })
    .catch(() => { throw new AiProviderError() })
  if (!response.ok) {
    await response.body?.cancel()
    throw new AiProviderError(response.status)
  }
  const body = await response.json().catch(() => { throw new AiProviderError() })
  const models = new Set<string>()
  for (const id of ids(body)) {
    if (typeof id === 'string' && hostedAiModelId.test(id) && !id.includes(apiKey)) models.add(id)
    if (models.size === 250) break
  }
  return [...models].sort()
}
