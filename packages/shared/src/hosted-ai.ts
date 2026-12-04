/**
 * AI providers a site owner can configure. Each external provider uses its official AI SDK adapter;
 * `openai-compatible` covers any other endpoint that implements the OpenAI Chat Completions API.
 * `baseURL` is the provider's public API root; deployments still approve every endpoint they allow.
 */
export const hostedAiProviders = {
  'workers-ai': { name: 'Cloudflare Workers AI', baseURL: null },
  openai: { name: 'OpenAI', baseURL: 'https://api.openai.com/v1' },
  anthropic: { name: 'Anthropic', baseURL: 'https://api.anthropic.com/v1' },
  google: { name: 'Google Gemini', baseURL: 'https://generativelanguage.googleapis.com/v1beta' },
  deepseek: { name: 'DeepSeek', baseURL: 'https://api.deepseek.com' },
  openrouter: { name: 'OpenRouter', baseURL: 'https://openrouter.ai/api/v1' },
  'openai-compatible': { name: 'OpenAI-compatible', baseURL: null },
} as const satisfies Record<string, { name: string; baseURL: string | null }>

export type HostedAiProvider = keyof typeof hostedAiProviders
export type ExternalAiProvider = Exclude<HostedAiProvider, 'workers-ai'>

export const hostedAiProviderIds = Object.keys(hostedAiProviders) as HostedAiProvider[]

export function isHostedAiProvider(value: unknown): value is HostedAiProvider {
  return typeof value === 'string' && Object.hasOwn(hostedAiProviders, value)
}

/** The provider's own API root when the deployment approves it, otherwise the first approved endpoint. */
export function defaultAiEndpoint(provider: ExternalAiProvider, approved: readonly string[]) {
  const base = hostedAiProviders[provider].baseURL
  return base && approved.includes(base) ? base : approved[0] ?? null
}

export function aiEndpointLabel(endpoint: string) {
  return Object.values(hostedAiProviders).find(provider => provider.baseURL === endpoint)?.name ?? endpoint
}

/** The provider whose API root this endpoint is, or the generic OpenAI-compatible adapter. */
export function aiProviderForEndpoint(endpoint: string): ExternalAiProvider {
  const match = (Object.entries(hostedAiProviders) as [HostedAiProvider, { baseURL: string | null }][])
    .find(([id, provider]) => id !== 'workers-ai' && provider.baseURL === endpoint)
  return (match?.[0] as ExternalAiProvider | undefined) ?? 'openai-compatible'
}

/** Media capabilities beyond text. Each is configured per deployment with its own provider and model. */
export const aiCapabilities = ['speech', 'transcription', 'image'] as const
export type AiCapability = typeof aiCapabilities[number]

export const speechLimits = { textChars: 4000 } as const

/** How long tutor run records and saved conversations are kept; managers choose within these bounds. */
export const aiTraceRetentionLimits = { defaultDays: 30, minDays: 1, maxDays: 365 } as const

export interface AiTraceRetention {
  days: number
  revision: number
}
