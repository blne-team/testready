import { speechLimits } from '../base/limits.ts'
import type { Locale } from '../base/locales.ts'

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
  nvidia: { name: 'NVIDIA', baseURL: 'https://integrate.api.nvidia.com/v1', auth: 'bearer', serves: ['text'], voice: null, speechSpeed: false, wordTimes: [] },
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
 * A daily allowance: the tokens (sent and received) a member may use of the organization's text models per UTC day. 0 means
 * none. A member's own applies first, then the one of their group with the lowest priority (ties to the lowest group id),
 * then the organization's.
 */
export const aiUsageLimits = { minDailyTokens: 0, maxDailyTokens: 10_000_000 } as const

/** The longest model id, profile or API key name, API key and speech voice the AI configuration accepts. */
export const aiFieldLimits = { modelChars: 200, nameChars: 80, apiKeyChars: 2048, voiceChars: 200 } as const

/**
 * The organization's system prompt, which leads the instructions of every text-model request: at most `chars` characters. That is
 * about 1,000 tokens of English and at most about 4,000 in scripts that take a token per character, a small part of the
 * smallest context we assume (`aiTaskLimits.customContextTokens`) and a modest cost on every request; the same size
 * as a teaching guide or a skill's instructions, and well within a D1 row and the default request body.
 */
export const aiSystemPromptLimits = { chars: 4000 } as const

/** Output budgets for a standalone task or connection test, and context for a custom text endpoint. */
export const aiTaskLimits = { completionTokens: 8192, probeTokens: 2048, customContextTokens: 32_000 } as const

/**
 * Per-call estimates when the model omits usage. Estimated output also respects the request's token cap. Transcription
 * reports no tokens, so a clip counts `audioTokensPerSecond` of its speech (Gemini's documented rate for audio input) and
 * its transcript's characters as text. A picture counts `pictureTokens`, about what the providers count for one of the size the
 * browser sends.
 */
export const aiUsageEstimate = { charsPerToken: 4, maxInputTokens: 100_000, audioTokensPerSecond: 32, pictureTokens: 1600 } as const

/** Synthetic input for testing audio settings without sending learner data. */
export const aiAudioProbe = { text: 'Hello, world.', language: 'en' } as const

/** Provider timeouts in milliseconds for media capabilities and model listing, and the most models a listing returns. */
export const aiCapabilityLimits = { speechMs: 30_000, transcriptionMs: 30_000, imageMs: 60_000, modelListMs: 15_000, modelListCount: 250 } as const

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
export interface AiProfileSettings {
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

/**
 * `GET …/ai`: an organization's AI as staff who may read it see it, at one revision, which every change names and moves
 * on. Which groups have a model of their own is a list beside it (`AiGroupAssignment`).
 */
export interface AiConfiguration {
  revision: number
  defaultProfileId: string | null
  /** Whether the default profile can run: its model is in pi's catalogue and the deployment approves its key's endpoint. */
  available: boolean
  endpointPolicy: AiEndpointPolicy
  credentials: AiCredential[]
  profiles: AiProfile[]
  media: AiMediaSetting[]
  /** The daily tokens of a member with no allowance of their own or from a group. */
  dailyTokens: number
  /** Sent first with every request to a text model; empty when the organization sends none. */
  systemPrompt: string
  /** The names of the ways of teaching its assistant can choose from. */
  skills: string[]
}

/** A provider API key a person of staff entered, sealed in D1 and never returned; profiles and media name it. */
export interface AiCredential {
  id: string
  endpoint: string
  name: string
  createdAt: number
  updatedAt: number
}

export interface AiProfile extends AiProfileSettings {
  id: string
  name: string
  /** The endpoint of its key. */
  endpoint: string
  /** How many groups are given it. */
  groups: number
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
 * A media capability an organization offers, with the provider, key (whose endpoint it uses), model and, for speech, the
 * default voice and the voices of particular languages (`voices`, empty for other capabilities).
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

/**
 * `GET …/ai/groups`: the model profile and daily allowance a group gives its members, in the order they apply: of a
 * member's groups, the one with the lowest `priority`.
 */
export interface AiGroupAssignment { id: string; name: string; profileId: string; priority: number; dailyTokens: number }

/** A member's daily allowance: their own (null when they have none), the one that applies and where it is from, and what they used of it today. */
export interface MemberAiAllowance {
  own: number | null
  effective: number
  source: 'member' | 'group' | 'organization'
  usedToday: number
}

/** Every change of the configuration names the revision it was read at. */
type AtRevision<T> = T & { revision: number }
/** `POST …/ai/credentials`: a new key for `endpoint`, sealed before it is stored. */
export type AiCredentialInput = AtRevision<{ id: string; endpoint: string; name: string; apiKey: string }>
/** `PUT …/ai/credentials/:id`: a replacement key, verified with every profile and audio capability that uses it. */
export type AiCredentialRotationInput = AtRevision<{ apiKey: string }>
/** `PUT …/ai/profiles/:id`; `POST …/ai/test` takes the settings alone. */
export type AiProfileInput = AtRevision<AiProfileSettings & { name: string; makeDefault: boolean }>
export type AiTestInput = AtRevision<AiProfileSettings>
/** `POST …/ai/models`: the models a provider lists for a key. */
export type AiConnectionInput = AtRevision<Pick<AiProfileSettings, 'provider' | 'credentialId'>>
/** `PUT …/ai/media/:capability`. */
export type AiMediaInput = AtRevision<Pick<AiMediaSetting, 'provider' | 'credentialId' | 'model' | 'voice' | 'voices'>>
/** `PUT …/ai/groups/:id`. */
export type AiGroupAssignmentInput = AtRevision<Pick<AiGroupAssignment, 'profileId' | 'priority' | 'dailyTokens'>>
export type AiDailyTokensInput = AtRevision<{ dailyTokens: number }>
/** `PUT …/ai/system-prompt`: within `aiSystemPromptLimits`; empty sends none. */
export type AiSystemPromptInput = AtRevision<{ systemPrompt: string }>
/** `PUT …/ai/members/:id`: the member's own allowance (null removes it), if it still is `expected`. */
export type MemberAiAllowanceInput = { dailyTokens: number | null; expected: number | null }
