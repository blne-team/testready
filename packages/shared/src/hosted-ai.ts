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

/**
 * Which endpoints managers may use. `any` comes from `AI_ALLOWED_ENDPOINTS=*`; otherwise only the listed base URLs.
 * With neither, external providers are unavailable.
 */
export interface AiEndpointPolicy {
  any: boolean
  endpoints: string[]
}

export const aiEndpointLimits = { chars: 500 } as const

/**
 * Normalizes an API base URL, or returns null when it is not a public HTTPS endpoint: no credentials, query or fragment,
 * and a DNS hostname rather than an IP address or localhost. Trailing slashes are removed.
 */
export function normalizeAiEndpoint(value: unknown): string | null {
  if (typeof value !== 'string' || !value.trim() || value.length > aiEndpointLimits.chars) return null
  let url: URL
  try {
    url = new URL(value.trim())
  } catch {
    return null
  }
  const host = url.hostname.toLowerCase()
  const ipLiteral = /^[\d.]+$/.test(host) || host.startsWith('[')
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash || url.port ||
      ipLiteral || !host.includes('.') || host === 'localhost' || host.endsWith('.localhost')) return null
  return `${url.origin}${url.pathname.replace(/\/+$/, '')}`
}

export function allowsAiEndpoint(policy: AiEndpointPolicy, endpoint: string) {
  return policy.any || policy.endpoints.includes(endpoint)
}

/** The provider's own API root when the policy allows it, otherwise the first listed endpoint. */
export function defaultAiEndpoint(provider: ExternalAiProvider, policy: AiEndpointPolicy) {
  const base = hostedAiProviders[provider].baseURL
  return base && allowsAiEndpoint(policy, base) ? base : policy.endpoints[0] ?? null
}

/** Endpoint suggestions for a provider: its API root, endpoints that already hold keys, and the deployment's listed ones. */
export function suggestedAiEndpoints(provider: ExternalAiProvider, policy: AiEndpointPolicy, saved: readonly string[] = []) {
  const base = hostedAiProviders[provider].baseURL
  const candidates = [...(base ? [base] : []), ...saved, ...policy.endpoints]
  return [...new Set(candidates)].filter(endpoint => allowsAiEndpoint(policy, endpoint))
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

/**
 * Tutor tokens (input and output) one account may use per UTC day, counted when each run finishes. AI configuration
 * editors set one number for every account within these bounds.
 */
export const aiUsageLimits = { defaultDailyTokens: 200_000, minDailyTokens: 1_000, maxDailyTokens: 10_000_000 } as const

/** Per-call estimates when the model omits usage. Estimated output also respects the request's token cap. */
export const aiUsageEstimate = { charsPerToken: 4, maxInputTokens: 100_000 } as const

/** Provider timeouts in milliseconds and retries for media capabilities and model listing. */
export const aiCapabilityLimits = { speechMs: 30_000, transcriptionMs: 30_000, imageMs: 60_000, modelListMs: 15_000, retries: 1 } as const

export interface AiTraceRetention {
  days: number
  revision: number
}
