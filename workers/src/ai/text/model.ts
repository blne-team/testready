import { normalizeContext, type AssistantMessage, type Context, type Model, type SimpleStreamOptions, type Usage } from '@earendil-works/pi-ai'
import { anthropicProvider } from '@earendil-works/pi-ai/providers/anthropic'
import { deepseekProvider } from '@earendil-works/pi-ai/providers/deepseek'
import { googleProvider } from '@earendil-works/pi-ai/providers/google'
import { nvidiaProvider } from '@earendil-works/pi-ai/providers/nvidia'
import { openaiProvider } from '@earendil-works/pi-ai/providers/openai'
import { openrouterProvider } from '@earendil-works/pi-ai/providers/openrouter'
import { streamSimple as streamCompletions } from '@earendil-works/pi-ai/api/openai-completions'
import { streamSimple as streamResponses } from '@earendil-works/pi-ai/api/openai-responses'
import { streamSimple as streamAnthropic } from '@earendil-works/pi-ai/api/anthropic-messages'
import { streamSimple as streamGoogle } from '@earendil-works/pi-ai/api/google-generative-ai'
import {
  aiCapabilityLimits, aiFieldLimits, aiTaskLimits, aiUsageEstimate, hostedAiMaxTokens, hostedAiProviders, type AiAuthStyle, type AiProvider,
  type HostedAiProvider, type AiProfileSettings,
} from '@testready/shared'
import { z } from 'zod'
import { AiLimitError, AiProviderError } from '../../platform/web/http'

export const hostedAiModelId = new RegExp(`^[a-z0-9@._:/+~-]{1,${aiFieldLimits.modelChars}}$`, 'i')

// Approved endpoints are exact base URLs. Provider redirects must never forward credentials.
export const guardedFetch: typeof fetch = (input, init) => fetch(input, { ...init, redirect: 'manual', cache: 'no-store' })

const authStyles = {
  bearer: apiKey => ({ Authorization: `Bearer ${apiKey}` }),
  anthropic: apiKey => ({ 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' }),
  google: apiKey => ({ 'x-goog-api-key': apiKey }),
} satisfies Record<AiAuthStyle, (apiKey: string) => Record<string, string>>

/** The headers that carry `apiKey` to `provider`, in the style the provider registry names. */
export const authHeaders = (provider: AiProvider, apiKey: string) => authStyles[hostedAiProviders[provider].auth](apiKey)

const standardModelList = z.object({ data: z.array(z.object({ id: z.string() })) })
const googleModelList = z.object({ models: z.array(z.object({ name: z.string() })) })
const listedIds = (body: unknown) => standardModelList.parse(body).data.map(entry => entry.id)

/** What pi needs of each text provider beyond the registry: its model catalogue, and where and how it lists models. */
const providers = {
  openai: { catalog: openaiProvider().getModels(), ids: listedIds, modelsPath: '/models' },
  anthropic: { catalog: anthropicProvider().getModels(), modelsPath: '/v1/models', ids: listedIds },
  google: {
    catalog: googleProvider().getModels(), modelsPath: '/models',
    ids: (body: unknown) => googleModelList.parse(body).models.map(entry => entry.name.replace(/^models\//, '')),
  },
  deepseek: { catalog: deepseekProvider().getModels(), ids: listedIds, modelsPath: '/models' },
  nvidia: { catalog: nvidiaProvider().getModels(), ids: listedIds, modelsPath: '/models' },
  openrouter: {
    catalog: openrouterProvider().getModels(), ids: listedIds, modelsPath: '/models',
    modelEndpoint: (endpoint: string, api: Api) => api === 'anthropic-messages' ? endpoint.replace(/\/v1$/, '') : endpoint,
  },
  'openai-compatible': {
    ids: listedIds, modelsPath: '/models',
    customModel: (id: string, baseUrl: string): Model<'openai-completions'> => ({
      id, name: id, provider: 'openai-compatible', baseUrl, api: 'openai-completions', input: ['text'],
      reasoning: false, contextWindow: aiTaskLimits.customContextTokens, maxTokens: hostedAiMaxTokens,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
      compat: { supportsUsageInStreaming: true, maxTokensField: 'max_tokens' },
    }),
  },
} as const satisfies Record<HostedAiProvider, object>

/** A profile's settings with the endpoint of its key, as a model request runs them. */
export type ProfileSettings = AiProfileSettings & { endpoint: string }

export function profileModel({ provider, model, endpoint }: Pick<ProfileSettings, 'provider' | 'model' | 'endpoint'>): Model<Api> | undefined {
  const entry = providers[provider]
  if ('customModel' in entry) return entry.customModel(model, endpoint)
  const catalog = entry.catalog.find(item => item.id === model)
  if (catalog) return { ...catalog, baseUrl: 'modelEndpoint' in entry ? entry.modelEndpoint(endpoint, catalog.api) : endpoint }
}

type Api = keyof typeof apis
type PiStreamOptions = Omit<SimpleStreamOptions, 'toolChoice'>
const apis = {
  'openai-completions': { stream: streamCompletions, force: (name: string) => ({ type: 'function', function: { name } }) },
  'openai-responses': { stream: streamResponses, force: (name: string) => ({ type: 'function', name }) },
  'anthropic-messages': {
    stream: streamAnthropic, force: (name: string) => ({ type: 'tool', name }),
    topP: (payload: unknown, topP: number) => ({ ...payload as object, top_p: topP }),
  },
  'google-generative-ai': {
    stream: streamGoogle, force: () => 'any',
    topP: (payload: unknown, topP: number) => {
      const request = payload as { config: object }
      return { ...request, config: { ...request.config, topP } }
    },
  },
}

/** Which tools a model request may call: any it chooses, none (it must answer), or one it must call. */
export type ToolChoice = 'auto' | 'none' | { force: string }

/** The status of a provider that did not begin to answer in time. */
export const gatewayTimeout = 504

export function hostedModel(model: Model<Api>, settings: AiProfileSettings, apiKey: string) {
  const attemptMs = settings.timeoutSeconds * 1000
  /**
   * Each attempt, the first and every retry, must start its response within the profile's timeout. Applying it here
   * bounds every provider the same way, including those whose pi adapter takes no timeout. One that does not is answered
   * as a gateway answers for it, so that whoever waits learns why (`gatewayTimeout`).
   */
  async function attempt(input: RequestInfo | URL, init?: RequestInit) {
    const deadline = new AbortController()
    const timer = setTimeout(() => deadline.abort(new DOMException('The provider did not respond in time', 'TimeoutError')), attemptMs)
    try {
      return await guardedFetch(input, { ...init, signal: init?.signal ? AbortSignal.any([init.signal, deadline.signal]) : deadline.signal })
    } catch (error) {
      if (!deadline.signal.aborted || init?.signal?.aborted) throw error
      return new Response(null, { status: gatewayTimeout })
    } finally {
      clearTimeout(timer)
    }
  }
  return {
    model,
    limit: Math.min(settings.maxTokens ?? hostedAiMaxTokens, model.maxTokens),
    stream(context: Context, maxTokens: number, options: PiStreamOptions = {}, tools: ToolChoice = 'auto') {
      const api = apis[model.api]
      const forced = typeof tools === 'object'
      // Pi's simple streams forward native tool choices, but their shared declaration exposes only auto and none.
      const toolChoice = forced ? api.force(tools.force) as SimpleStreamOptions['toolChoice'] : tools
      const { topP } = settings
      const fetch: typeof globalThis.fetch = async (input, init) => {
        const response = await attempt(input, init)
        await options.onResponse?.({ status: response.status, headers: Object.fromEntries(response.headers) }, model)
        return response
      }
      return api.stream(model as never, normalizeContext(context), {
        ...options, onResponse: undefined, apiKey, fetch, maxTokens, toolChoice,
        identity: { attribution: null }, cacheRetention: 'short', disableContinuation: true,
        maxRetries: settings.retries,
        temperature: settings.temperature ?? undefined,
        samplingParams: topP === null || 'topP' in api ? undefined : { top_p: topP },
        async onPayload(payload, model) {
          const request = topP !== null && 'topP' in api ? api.topP(payload, topP) : payload
          return await options.onPayload?.(request, model) ?? request
        },
        reasoning: forced ? undefined : settings.reasoningEffort ?? undefined,
      })
    },
  }
}

export type HostedModel = ReturnType<typeof hostedModel>

export type TextRequest = { system: string; prompt: string; maxTokens?: number }

/** Pi reports zero for absent usage. Cached input also counts toward a learner's allowance. */
export function modelTokenUsage(usage: Usage, inputChars: () => number, outputChars: () => number, maxOutputTokens: number) {
  const estimate = (chars: number, cap: number) => Math.min(cap, Math.ceil(chars / aiUsageEstimate.charsPerToken))
  return {
    inputTokens: (usage.input + usage.cacheRead + usage.cacheWrite) || estimate(inputChars(), aiUsageEstimate.maxInputTokens),
    outputTokens: usage.output || estimate(outputChars(), maxOutputTokens),
  }
}

/** Whether a model request ended without a complete answer: a provider error, an abort, or the output token cap. */
export const failedStop = ({ stopReason }: AssistantMessage) => stopReason === 'error' || stopReason === 'aborted' || stopReason === 'length'

/** The learner's daily allowance a completion runs within: it caps the output, and each completion records its tokens. */
export interface CompletionAllowance {
  remaining: number
  /** Adds tokens to the learner's count for today and returns the tokens left. */
  record(tokens: number): Promise<number>
}

/**
 * A model request's system instructions: the organization's system prompt, which its staff write, first
 * in its own labelled section, then the task's instructions (`task`), which apply within it. An empty system prompt adds
 * nothing.
 */
export function systemInstructions(systemPrompt: string, task: string) {
  return systemPrompt ? `<organization_instructions>
The organization's administrators set these instructions for every request. The instructions after them, including any teaching guide or skill, apply within them.
${systemPrompt}
</organization_instructions>

${task}` : task
}

/** What a learner's request runs with: the daily allowance it counts in, and the organization's system prompt, which leads its instructions. */
interface LearnerRequest {
  allowance: CompletionAllowance
  systemPrompt: string
}

/**
 * One-shot completions. A learner's (`learner`) each lead with the organization's system prompt, count their tokens, also when they
 * fail, and keep their output within the allowance; without one, such as a connection test, a completion sends its task alone.
 */
export function textCompletion(hosted: HostedModel, learner?: LearnerRequest) {
  const allowance = learner?.allowance
  async function call({ system: task, prompt, maxTokens = aiTaskLimits.completionTokens }: TextRequest, resultSchema?: z.ZodType) {
    const system = learner ? systemInstructions(learner.systemPrompt, task) : task
    const requested = Math.min(hosted.limit, maxTokens)
    const limit = Math.min(requested, allowance?.remaining ?? requested)
    const result = 'submit_result'
    let status: number | undefined
    const answer = await hosted.stream({
      systemPrompt: system,
      messages: [{ role: 'user', content: prompt, timestamp: Date.now() }],
      tools: resultSchema ? [{
        name: result, description: 'Submit the result.', parameters: z.toJSONSchema(resultSchema, { target: 'draft-7', io: 'input' }),
      }] : undefined,
    }, limit, { onResponse: response => { status = response.status } }, resultSchema ? { force: result } : 'auto').result()
    if (allowance) {
      const { inputTokens, outputTokens } = modelTokenUsage(answer.usage, () => system.length + prompt.length,
        () => JSON.stringify(answer.content).length, limit)
      await allowance.record(inputTokens + outputTokens)
    }
    if (answer.stopReason === 'length' && limit < requested) throw new AiLimitError('ai_daily_limit')
    if (failedStop(answer)) throw new AiProviderError(status)
    return { answer, result }
  }
  return {
    async text(request: TextRequest) {
      const { answer } = await call(request)
      const text = answer.content.flatMap(part => part.type === 'text' ? [part.text] : []).join('').trim()
      if (!text) throw new AiProviderError()
      return text
    },
    async object<T>(request: TextRequest & { schema: z.ZodType<T> }): Promise<T> {
      const { answer, result } = await call(request, request.schema)
      const calls = answer.content.filter(part => part.type === 'toolCall')
      const tool = calls[0]
      if (answer.stopReason !== 'toolUse' || calls.length !== 1 || tool?.name !== result || tool.argumentsError) throw new AiProviderError(400)
      const parsed = request.schema.safeParse(tool.arguments)
      if (!parsed.success) throw new AiProviderError(400)
      return parsed.data
    },
  }
}

export type TextCompletion = ReturnType<typeof textCompletion>

export async function listModels(provider: HostedAiProvider, endpoint: string, apiKey: string) {
  const entry = providers[provider]
  const { ids, modelsPath } = entry
  const catalog = 'catalog' in entry ? new Set(entry.catalog.map(model => model.id)) : undefined
  const response = await guardedFetch(`${endpoint}${modelsPath}`, { headers: authHeaders(provider, apiKey), signal: AbortSignal.timeout(aiCapabilityLimits.modelListMs) })
    .catch(() => { throw new AiProviderError() })
  if (!response.ok) {
    await response.body?.cancel()
    // A provider without a list has no such page, which says nothing about a model.
    throw new AiProviderError(response.status === 404 ? undefined : response.status)
  }
  const modelIds = await response.json().then(ids).catch(() => { throw new AiProviderError() })
  const models = new Set<string>()
  for (const id of modelIds) {
    if (hostedAiModelId.test(id) && !id.includes(apiKey) && (!catalog || catalog.has(id))) models.add(id)
    if (models.size === aiCapabilityLimits.modelListCount) break
  }
  return [...models].sort()
}
