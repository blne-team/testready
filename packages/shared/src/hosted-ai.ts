import { speechLimits } from './limits.ts'
import type { Locale } from './locales.ts'

/** The media capabilities beyond text a site can offer, each with its own provider, model and key. */
export const aiCapabilities = ['speech', 'transcription', 'image'] as const
export type AiCapability = typeof aiCapabilities[number]
/** What a provider serves: text models (model profiles), or a media capability. */
type AiUse = 'text' | AiCapability

/** How a provider's requests carry the key: a bearer token, Anthropic's `x-api-key` with its version, or Google's `x-goog-api-key`. */
export type AiAuthStyle = 'bearer' | 'anthropic' | 'google'

interface AiProviderEntry {
  name: string
  /** The provider's public API root, or null for a provider whose endpoint the site enters. */
  baseURL: string | null
  auth: AiAuthStyle
  serves: readonly AiUse[]
  /** The voice a new speech setting starts with, or null when the provider chooses one. */
  voice: string | null
  /** Whether its speech requests take a pace (`speechLimits.speed`); one that does not speaks at its own. */
  speechSpeed: boolean
  /**
   * The languages (primary subtags) in which its speech comes with reliable word times, which time a lesson to its
   * narration (design/lesson-timing.md); empty for a provider that gives none.
   */
  wordTimes: readonly string[]
}

/**
 * The one registry of AI providers a site can use, for text models and media capabilities alike. Text providers run on
 * their pi API, and `openai-compatible` covers any other endpoint that implements the OpenAI Chat Completions API;
 * `pi-image` is any image backend that speaks pi's image protocol. Deployments still approve every endpoint they allow.
 */
export const hostedAiProviders = {
  openai: { name: 'OpenAI', baseURL: 'https://api.openai.com/v1', auth: 'bearer', serves: ['text', 'speech', 'transcription'], voice: 'alloy', speechSpeed: true, wordTimes: [] },
  anthropic: { name: 'Anthropic', baseURL: 'https://api.anthropic.com', auth: 'anthropic', serves: ['text'], voice: null, speechSpeed: false, wordTimes: [] },
  google: {
    name: 'Google Gemini', baseURL: 'https://generativelanguage.googleapis.com/v1beta', auth: 'google',
    serves: ['text', 'speech', 'transcription'], voice: 'Kore', speechSpeed: false, wordTimes: [],
  },
  deepseek: { name: 'DeepSeek', baseURL: 'https://api.deepseek.com', auth: 'bearer', serves: ['text'], voice: null, speechSpeed: false, wordTimes: [] },
  openrouter: { name: 'OpenRouter', baseURL: 'https://openrouter.ai/api/v1', auth: 'bearer', serves: ['text'], voice: null, speechSpeed: false, wordTimes: [] },
  'openai-compatible': { name: 'OpenAI-compatible', baseURL: null, auth: 'bearer', serves: ['text'], voice: null, speechSpeed: false, wordTimes: [] },
  'fish-audio': {
    name: 'Fish Audio', baseURL: 'https://api.fish.audio/v1', auth: 'bearer', serves: ['speech', 'transcription'], voice: null, speechSpeed: true,
    // Not Arabic, whose words it gives one time together.
    wordTimes: ['zh', 'en', 'ja', 'ko', 'es', 'fr', 'de', 'ru'],
  },
  'pi-image': { name: 'pi-image', baseURL: null, auth: 'bearer', serves: ['image'], voice: null, speechSpeed: false, wordTimes: [] },
} as const satisfies Record<string, AiProviderEntry>

export type AiProvider = keyof typeof hostedAiProviders
export const aiProviderIds = Object.keys(hostedAiProviders) as AiProvider[]
/** The providers that serve `U`. */
export type AiProviderFor<U extends AiUse> = { [P in AiProvider]: U extends typeof hostedAiProviders[P]['serves'][number] ? P : never }[AiProvider]
/** The providers a model profile can use. */
export type HostedAiProvider = AiProviderFor<'text'>

/** The providers that serve `use`, in registry order. */
export function aiProvidersFor<U extends AiUse>(use: U): AiProviderFor<U>[] {
  return aiProviderIds.filter((provider): provider is AiProviderFor<U> => (hostedAiProviders[provider].serves as readonly AiUse[]).includes(use))
}

export const hostedAiProviderIds = aiProvidersFor('text')

/**
 * Which endpoints managers may use. `any` comes from `AI_ALLOWED_ENDPOINTS=*`; otherwise only the listed base URLs.
 * With neither, external providers are unavailable.
 */
export interface AiEndpointPolicy {
  any: boolean
  endpoints: string[]
}

const aiEndpointLimits = { chars: 500 } as const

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

/** A key is tied to a deployment-approved endpoint. A provider with a fixed API root accepts only that root. */
export function aiEndpointError(policy: AiEndpointPolicy, provider: AiProvider, endpoint: string): 'ai_endpoint_unavailable' | 'ai_endpoint_mismatch' | null {
  if (!allowsAiEndpoint(policy, endpoint)) return 'ai_endpoint_unavailable'
  const root = hostedAiProviders[provider].baseURL
  return root !== null && endpoint !== root ? 'ai_endpoint_mismatch' : null
}

/** Endpoint suggestions for a new key: every provider's API root and the deployment's listed endpoints that the policy allows. */
export function suggestedAiEndpoints(policy: AiEndpointPolicy) {
  const roots = Object.values(hostedAiProviders).flatMap(provider => provider.baseURL ? [provider.baseURL] : [])
  return [...new Set([...roots, ...policy.endpoints])].filter(endpoint => allowsAiEndpoint(policy, endpoint))
}

/** How long tutor run records (traces and saved run content) are kept; the owner chooses within these bounds. */
export const aiTraceRetentionLimits = { defaultDays: 30, minDays: 1, maxDays: 365 } as const

/**
 * A daily tutor allowance: the tokens (sent and received) an account may use per UTC day. 0 means no tutor. An account's
 * own allowance applies first, then the one of its group assignment with the lowest priority (ties to the lowest group
 * id), then the site default.
 */
export const aiUsageLimits = { defaultDailyTokens: 200_000, minDailyTokens: 0, maxDailyTokens: 10_000_000 } as const

/** The longest model id, profile or API key name, API key and speech voice the AI configuration accepts. */
export const aiFieldLimits = { modelChars: 200, nameChars: 80, apiKeyChars: 2048, voiceChars: 200 } as const

/**
 * The site's system prompt, which leads the instructions of every text-model request: at most `chars` characters. That is
 * about 1,000 tokens of English and at most about 4,000 in scripts that take a token per character, a small part of the
 * smallest context the site assumes (`aiTaskLimits.customContextTokens`) and a modest cost on every request; the same size
 * as a teaching guide or a skill's instructions, and well within a D1 row and the default request body.
 */
export const aiSystemPromptLimits = { chars: 4000 } as const

/** Output budgets for a standalone task or connection test, and context for a custom text endpoint. */
export const aiTaskLimits = { completionTokens: 8192, probeTokens: 2048, customContextTokens: 32_000 } as const

/**
 * Per-call estimates when the model omits usage. Estimated output also respects the request's token cap. Transcription
 * reports no tokens, so a clip counts `audioTokensPerSecond` of its speech (Gemini's documented rate for audio input) and
 * its transcript's characters as text.
 */
export const aiUsageEstimate = { charsPerToken: 4, maxInputTokens: 100_000, audioTokensPerSecond: 32 } as const

/** Synthetic input for testing audio settings without sending learner data. */
export const aiAudioProbe = { text: 'Hello, world.', language: 'en' } as const

/** Provider timeouts in milliseconds for media capabilities and model listing, and the most models a listing returns. */
export const aiCapabilityLimits = { speechMs: 30_000, transcriptionMs: 30_000, imageMs: 60_000, modelListMs: 15_000, modelListCount: 250 } as const

export interface AiTraceRetention {
  days: number
  revision: number
}

/** The thinking levels a profile may request, pi's levels; a profile's `reasoningEffort` of null turns thinking off. */
export const hostedAiReasoningEfforts = ['minimal', 'low', 'medium', 'high', 'xhigh', 'max'] as const
type ReasoningEffort = typeof hostedAiReasoningEfforts[number]
export const hostedAiMaxTokens = 65536
/** Bounds of a model profile's request settings; a group assignment's priority is a `groupPriority`. */
export const hostedAiProfileLimits = {
  temperature: { min: 0, max: 2 }, topP: { min: 0.001, max: 1 }, timeoutSeconds: { min: 5, max: 60 }, retries: { min: 0, max: 2 },
} as const
/** The request settings a new model profile starts from, within `hostedAiProfileLimits`. */
export const hostedAiProfileDefaults = { timeoutSeconds: 30, retries: 0 } as const

/** The request settings of a model profile: its provider, the key it connects with (whose endpoint it uses) and its model. */
export interface HostedAiSettings {
  provider: HostedAiProvider
  credentialId: string
  model: string
  maxTokens: number | null
  temperature: number | null
  topP: number | null
  reasoningEffort: ReasoningEffort | null
  timeoutSeconds: number
  retries: number
}

/** `GET /manager/ai`: the site's AI configuration as an AI configuration reader sees it, at its revision. */
export interface HostedAiSettingsView {
  defaultProfileId: string | null
  revision: number
  /** Whether the site default profile can run: its model is in pi's catalogue and the deployment approves its key's endpoint. */
  available: boolean
  endpointPolicy: AiEndpointPolicy
  credentials: AiCredential[]
  profiles: HostedAiProfile[]
  media: AiMediaSetting[]
  groups: HostedAiGroupRoute[]
  /** The site default allowance: the daily tutor tokens of learners without a group or personal allowance. */
  dailyTokens: number
  /** The site's system prompt, sent first with every text-model request; empty when the site sends none. */
  systemPrompt: string
}

/** A provider API key staff entered, sealed in D1 and never returned; profiles and media capabilities name it. */
export interface AiCredential {
  id: string
  endpoint: string
  name: string
  createdAt: number
  updatedAt: number
}

export interface HostedAiProfile extends HostedAiSettings {
  id: string
  name: string
  /** The endpoint of its key. */
  endpoint: string
  /** Whether a learner group's assignment names it. */
  assigned: boolean
}

/**
 * A voice for the speech of one language: narration and read aloud in `language` use it, at its pace, in place of the
 * default voice, which speaks at the provider's own pace.
 */
export interface AiSpeechVoice {
  /** A language as its primary subtag, one of `supportedLocales`: `zh` covers a lesson in `zh-Hans`. */
  language: Locale
  voice: string
  /** A multiple of the voice's own pace, within `speechLimits.speed`; 1 unless the provider takes a pace (`speechSpeed`). */
  speed: number
}

/**
 * A media capability the site offers, with the provider, key (whose endpoint it uses), model and, for speech, the default
 * voice and the voices of particular languages (`voices`, empty for other capabilities).
 */
export interface AiMediaSetting {
  capability: AiCapability
  provider: AiProviderFor<AiCapability>
  credentialId: string
  endpoint: string
  model: string
  voice: string | null
  voices: AiSpeechVoice[]
}

/**
 * The voice that says text in `language` (a language tag) and its pace: the voice of its primary language subtag (`zh` for
 * `zh-Hans`) when the setting has one, otherwise the setting's voice at the provider's own pace.
 */
export function speechVoice(setting: Pick<AiMediaSetting, 'voice' | 'voices'>, language: string) {
  const primary = language.split('-')[0]!.toLowerCase()
  const entry = setting.voices.find(voice => voice.language === primary)
  return entry ? { voice: entry.voice, speed: entry.speed } : { voice: setting.voice, speed: speechLimits.speed.normal }
}

/** Whether `provider` times the words it says in `language` (a BCP 47 tag). */
export const timesWords = (provider: AiProvider, language: string) =>
  (hostedAiProviders[provider].wordTimes as readonly string[]).includes(language.split('-')[0]!.toLowerCase())

/** A group's model profile, its priority among overlapping groups and its daily allowance; all null when it has none. */
export interface HostedAiGroupRoute {
  id: string
  name: string
  canAssign: boolean
  profileId: string | null
  priority: number | null
  dailyTokens: number | null
}

/**
 * An account's daily tutor allowance as AI configuration readers see it in Users: its own (`personal`, null when it has
 * none), and the one that applies now with where it comes from.
 */
export interface AccountAiAllowance {
  personal: number | null
  effective: number
  source: 'account' | 'group' | 'site'
}

/** `POST /manager/ai/credentials`: a new key for `endpoint`, sealed before it is stored. */
export interface AiCredentialInput { revision: number; id: string; endpoint: string; name: string; apiKey: string }
/** `PUT /manager/ai/credentials/:id`: a replacement key, verified with every profile and audio capability that uses it. */
export type AiCredentialRotationInput = { revision: number; apiKey: string }
/** `PUT /manager/ai/profiles/:id`; `POST /manager/ai/test` takes the settings alone. */
export type HostedAiProfileInput = HostedAiSettings & { revision: number; name: string; makeDefault: boolean }
export type HostedAiTestInput = HostedAiSettings & { revision: number }
/** `POST /manager/ai/models`: the models a provider lists for a key. */
export type HostedAiConnectionInput = Pick<HostedAiSettings, 'provider' | 'credentialId'> & { revision: number }
/** `PUT /manager/ai/media/:capability`. */
export type AiMediaInput = Pick<AiMediaSetting, 'provider' | 'credentialId' | 'model' | 'voice' | 'voices'> & { revision: number }
/** `PUT /manager/ai/groups/:id`: the group's assignment, or all null to remove it. */
export type HostedAiGroupRouteInput = Pick<HostedAiGroupRoute, 'profileId' | 'priority' | 'dailyTokens'> & { revision: number }
export type HostedAiUsageInput = { revision: number; dailyTokens: number }
/** `PUT /manager/ai/system-prompt`: the site's system prompt, within `aiSystemPromptLimits`; empty sends none. */
export type HostedAiSystemPromptInput = { revision: number; systemPrompt: string }
/** `PUT /manager/ai/accounts/:id`: the account's own allowance (null removes it), if it still is `expected`. */
export type AccountAiAllowanceInput = { dailyTokens: number | null; expected: number | null }
