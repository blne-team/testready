import { createGoogleGenerativeAI } from '@ai-sdk/google'
import { createOpenAI } from '@ai-sdk/openai'
import type { ImageModelV4, SpeechModelV4, TranscriptionModelV4 } from '@ai-sdk/provider'
import { createAI } from 'agents/models/ai-sdk'
import { generateImage, generateSpeech, transcribe } from 'ai'
import { z } from 'zod'
import { aiCapabilities, aiCapabilityLimits, type AiCapability } from '@testready/shared'
import type { Bindings } from '../platform/http'
import { createFishAudio, fishAudioSpeechMediaType } from './fish-audio'
import { AiProviderError, guardedFetch, providerStatus } from './model'

/**
 * Media capabilities (speech, transcription, image) are configured per deployment in the `AI_CAPABILITIES` variable:
 *   { "speech": { "provider": "fish-audio", "model": "s2.1-pro", "voice": "<reference id>", "apiKeySecret": "FISH_API_KEY" },
 *     "transcription": { "provider": "fish-audio", "model": "transcribe-2-pro", "apiKeySecret": "FISH_API_KEY" },
 *     "image": { "provider": "workers-ai", "model": "@cf/black-forest-labs/flux-1-schnell" } }
 * `apiKeySecret` names the Worker secret that holds the provider key. A capability that is not configured is unavailable.
 */
const providerOf = { speech: ['fish-audio', 'openai', 'google', 'workers-ai'], transcription: ['fish-audio', 'openai', 'google', 'workers-ai'], image: ['openai', 'google', 'workers-ai'] } as const

const entry = <P extends readonly [string, ...string[]]>(providers: P) => z.object({
  provider: z.enum(providers),
  model: z.string().min(1).max(200),
  apiKeySecret: z.string().regex(/^[A-Z][A-Z0-9_]{0,63}$/).optional(),
  baseURL: z.url().startsWith('https://').optional(),
  voice: z.string().max(200).optional(),
})
const configuration = z.object({
  speech: entry(providerOf.speech).optional(),
  transcription: entry(providerOf.transcription).optional(),
  image: entry(providerOf.image).optional(),
}).strict()
type CapabilityConfiguration = z.infer<typeof configuration>
type Entry = NonNullable<CapabilityConfiguration[AiCapability]>

function readConfiguration(env: Bindings): CapabilityConfiguration {
  if (!env.AI_CAPABILITIES) return {}
  const parsed = configuration.safeParse(JSON.parse(env.AI_CAPABILITIES))
  if (!parsed.success) throw new Error(`Invalid AI_CAPABILITIES: ${z.prettifyError(parsed.error)}`)
  return parsed.data
}

function apiKey(env: Bindings, setting: Entry) {
  const key = setting.apiKeySecret && (env as unknown as Record<string, unknown>)[setting.apiKeySecret]
  return typeof key === 'string' && key ? key : undefined
}

function available(env: Bindings, setting: Entry | undefined): setting is Entry {
  if (!setting) return false
  return setting.provider === 'workers-ai' ? !!env.AI : !!apiKey(env, setting)
}

/** Capabilities this deployment can serve right now. */
export function configuredCapabilities(env: Bindings): AiCapability[] {
  try {
    const config = readConfiguration(env)
    return aiCapabilities.filter(capability => available(env, config[capability]))
  } catch (error) {
    // A misconfigured deployment disables media capabilities rather than every signed-in request.
    console.error('TestReady AI capabilities unavailable', { error: error instanceof Error ? error.message : 'unknown' })
    return []
  }
}

function providerFor(env: Bindings, setting: Entry) {
  const key = apiKey(env, setting)!
  switch (setting.provider) {
    case 'fish-audio': return createFishAudio({ apiKey: key, baseURL: setting.baseURL, fetch: guardedFetch })
    case 'openai': return createOpenAI({ apiKey: key, baseURL: setting.baseURL, fetch: guardedFetch })
    case 'google': return createGoogleGenerativeAI({ apiKey: key, baseURL: setting.baseURL, fetch: guardedFetch })
    case 'workers-ai': return createAI({ binding: env.AI! })
  }
}

function setting(env: Bindings, capability: AiCapability) {
  const value = readConfiguration(env)[capability]
  if (!available(env, value)) throw new AiProviderError(503)
  return value
}

const failure = (error: unknown) => { throw error instanceof AiProviderError ? error : new AiProviderError(providerStatus(error)) }

/** Ends a provider call at the capability's time limit, or earlier when the caller's signal aborts. */
const deadline = (milliseconds: number, signal?: AbortSignal) =>
  signal ? AbortSignal.any([signal, AbortSignal.timeout(milliseconds)]) : AbortSignal.timeout(milliseconds)

export async function synthesizeSpeech(env: Bindings, input: { text: string; language?: string; abortSignal?: AbortSignal }) {
  const config = setting(env, 'speech')
  const provider = providerFor(env, config) as { speech(id: string): SpeechModelV4 }
  const outputFormat = 'mp3'
  const { audio } = await generateSpeech({
    model: provider.speech(config.model), text: input.text, voice: config.voice, outputFormat, language: input.language,
    abortSignal: deadline(aiCapabilityLimits.speechMs, input.abortSignal), maxRetries: aiCapabilityLimits.retries,
  }).catch(failure)
  const mediaType = config.provider === 'fish-audio' ? fishAudioSpeechMediaType(outputFormat) : audio.mediaType
  return { audio: audio.uint8Array, mediaType }
}

export async function transcribeAudio(env: Bindings, input: { audio: Uint8Array; language?: string; abortSignal?: AbortSignal }) {
  const config = setting(env, 'transcription')
  const provider = providerFor(env, config) as { transcription(id: string): TranscriptionModelV4 }
  const { text } = await transcribe({
    model: provider.transcription(config.model), audio: input.audio,
    abortSignal: deadline(aiCapabilityLimits.transcriptionMs, input.abortSignal), maxRetries: aiCapabilityLimits.retries,
    providerOptions: input.language ? { fishAudio: { language: input.language }, openai: { language: input.language } } : undefined,
  }).catch(failure)
  return text.trim()
}

export async function createImages(env: Bindings, input: { prompt: string; count: number; abortSignal?: AbortSignal }) {
  const config = setting(env, 'image')
  const provider = providerFor(env, config) as { image(id: string): ImageModelV4 }
  const { images } = await generateImage({
    model: provider.image(config.model), prompt: input.prompt, n: input.count,
    abortSignal: deadline(aiCapabilityLimits.imageMs, input.abortSignal), maxRetries: aiCapabilityLimits.retries,
  }).catch(failure)
  return images.map(image => ({ base64: image.base64, mediaType: image.mediaType }))
}
