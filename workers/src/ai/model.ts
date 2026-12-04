import { createAnthropic } from '@ai-sdk/anthropic'
import { createDeepSeek } from '@ai-sdk/deepseek'
import { createGoogleGenerativeAI } from '@ai-sdk/google'
import { createOpenAI } from '@ai-sdk/openai'
import { createOpenAICompatible } from '@ai-sdk/openai-compatible'
import { createOpenRouter } from '@openrouter/ai-sdk-provider'
import { createAI } from 'agents/models/ai-sdk'
import { APICallError, generateText, Output, type GeneratedFile, type LanguageModel } from 'ai'
import type { z } from 'zod'
import type { ExternalAiProvider } from '@testready/shared'
import { hostedAiMaxTokens, type HostedAiSettings } from '@testready/shared'
import { tutorImageSource, type TutorImage } from '@testready/shared'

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
const guardedFetch: typeof fetch = (input, init) => fetch(input, { ...init, redirect: 'manual', cache: 'no-store' })

type External = { baseURL: string; apiKey: string }
/** Anthropic requires an explicit API version on direct HTTP calls such as model listing. */
const anthropicApiVersion = '2023-06-01'
const bearer = (apiKey: string) => ({ Authorization: `Bearer ${apiKey}` })
const listedIds = (body: unknown) => ((body as { data?: { id?: unknown }[] })?.data ?? []).map(entry => entry?.id)

/** Official AI SDK adapter per provider, plus how that provider lists the models a key can use. */
const providers: Record<ExternalAiProvider, {
  model(connection: External, modelId: string): LanguageModel
  models: { headers(apiKey: string): Record<string, string>; ids(body: unknown): unknown[] }
}> = {
  openai: {
    model: ({ baseURL, apiKey }, id) => createOpenAI({ baseURL, apiKey, fetch: guardedFetch })(id),
    models: { headers: bearer, ids: listedIds },
  },
  anthropic: {
    model: ({ baseURL, apiKey }, id) => createAnthropic({ baseURL, apiKey, fetch: guardedFetch })(id),
    models: { headers: apiKey => ({ 'x-api-key': apiKey, 'anthropic-version': anthropicApiVersion }), ids: listedIds },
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
    if (images.length >= 4 || !file.mediaType.startsWith('image/')) continue
    const source = tutorImageSource(`data:${file.mediaType};base64,${file.base64}`)
    if (source && !images.some(image => image.src === source.src)) images.push(source)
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
    settings: maxTokens => ({
      maxOutputTokens: Math.min(Math.max(1, settings.maxTokens ?? maxTokens), hostedAiMaxTokens),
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

/** One-shot model calls for generation, grading, staff previews and connection tests. */
export interface TextCompletion {
  text(request: TextRequest): Promise<string>
  /** Structured output validated against `schema`; output that does not match is a provider failure. */
  object<T>(request: TextRequest & { schema: z.ZodType<T> }): Promise<T>
}

export function textCompletion(hosted: HostedModel): TextCompletion {
  const failed = (error: unknown): never => { throw new AiProviderError(providerStatus(error)) }
  return {
    async text({ system, prompt, maxTokens = 8192 }) {
      const result = await generateText({ model: hosted.model, instructions: system, prompt, ...hosted.settings(maxTokens) }).catch(failed)
      if (!result.text.trim()) throw new AiProviderError()
      return result.text
    },
    async object({ system, prompt, maxTokens = 8192, schema }) {
      const result = await generateText({
        model: hosted.model, instructions: system, prompt, output: Output.object({ schema }), ...hosted.settings(maxTokens),
      }).catch(failed)
      return result.output
    },
  }
}

export async function listModels(provider: ExternalAiProvider, endpoint: string, apiKey: string) {
  const { headers, ids } = providers[provider].models
  const response = await guardedFetch(`${endpoint}/models`, { headers: headers(apiKey), signal: AbortSignal.timeout(15_000) })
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
