import { generateImages } from '@earendil-works/pi-ai/api/pi-image'
import { z } from 'zod'
import { aiCapabilities, aiCapabilityLimits, hostedAiProviders, inlineTutorImage, type AiCapability } from '@testready/shared'
import type { Bindings } from '../platform/http'
import { fishAudio } from './fish-audio'
import { googleAudio, openAiAudio } from './audio'
import { guardedFetch, hostedAiModelId } from './model'
import { AiProviderError } from '../platform/http'

const fields = {
  model: z.string().regex(hostedAiModelId),
  apiKeySecret: z.string().regex(/^[A-Z][A-Z0-9_]{0,63}$/),
}
const endpoint = z.url().startsWith('https://').transform(url => url.replace(/\/+$/, ''))
const audioProviders = {
  'fish-audio': { adapter: fishAudio, baseURL: 'https://api.fish.audio/v1', voice: undefined },
  openai: { adapter: openAiAudio, baseURL: hostedAiProviders.openai.baseURL, voice: 'alloy' },
  google: { adapter: googleAudio, baseURL: hostedAiProviders.google.baseURL, voice: 'Kore' },
}
const audioProvider = z.enum(Object.keys(audioProviders) as (keyof typeof audioProviders)[])
const audioConfig = z.strictObject({ ...fields, provider: audioProvider, baseURL: endpoint.optional() })
const configuration = z.strictObject({
  speech: audioConfig.extend({ voice: z.string().max(200).optional() }).transform(value => {
    const provider = audioProviders[value.provider]
    return { ...value, baseURL: value.baseURL ?? provider.baseURL, voice: value.voice ?? provider.voice }
  }).optional(),
  transcription: audioConfig.transform(value => ({
    ...value, baseURL: value.baseURL ?? audioProviders[value.provider].baseURL,
  })).optional(),
  image: z.strictObject({ ...fields, provider: z.literal('pi-image'), baseURL: endpoint }).optional(),
})

/** The deployment's media providers with their keys, set on each request by the app (`c.get('aiMedia')`). */
export type AiMedia = ReturnType<typeof parseMedia>
declare module 'hono' {
  interface ContextVariableMap { aiMedia: AiMedia }
}

function parseMedia(env: Bindings) {
  let value: unknown
  try {
    value = JSON.parse(env.AI_CAPABILITIES ?? '{}')
  } catch {
    throw new Error('AI_CAPABILITIES is not JSON')
  }
  const parsed = configuration.safeParse(value)
  if (!parsed.success) throw new Error(`AI_CAPABILITIES is invalid at ${parsed.error.issues.map(issue => issue.path.join(' / ') || '(top level)').join(', ')}`)
  const bindings = env as unknown as Record<string, unknown>
  function withKey<T extends { apiKeySecret: string }>(capability: string, setting: T | undefined) {
    if (!setting) return undefined
    const key = bindings[setting.apiKeySecret]
    if (typeof key !== 'string' || !key) throw new Error(`AI_CAPABILITIES ${capability} names the secret ${setting.apiKeySecret}, which is not set`)
    return { ...setting, apiKey: key }
  }
  const config = parsed.data
  return {
    speech: withKey('speech', config.speech), transcription: withKey('transcription', config.transcription), image: withKey('image', config.image),
  }
}

const parsedMedia = new WeakMap<Bindings, AiMedia>()

/**
 * The media capabilities `AI_CAPABILITIES` configures, read once per set of bindings. An invalid value, or a capability
 * whose key secret is missing, is a deployment error: every request fails with it logged until the configuration is fixed.
 */
export function configuredMedia(env: Bindings): AiMedia {
  let media = parsedMedia.get(env)
  if (!media) parsedMedia.set(env, media = parseMedia(env))
  return media
}

export function configuredCapabilities(media: AiMedia): AiCapability[] {
  return aiCapabilities.filter(capability => media[capability])
}

const deadline = (milliseconds: number, signal: AbortSignal) => AbortSignal.any([signal, AbortSignal.timeout(milliseconds)])

export function synthesizeSpeech(config: NonNullable<AiMedia['speech']>,
  input: { text: string; language: string; abortSignal: AbortSignal }) {
  return audioProviders[config.provider].adapter.speech(config, input.text, input.language, deadline(aiCapabilityLimits.speechMs, input.abortSignal))
}

export function transcribeAudio(config: NonNullable<AiMedia['transcription']>,
  input: { audio: Uint8Array; language: string; abortSignal: AbortSignal }) {
  return audioProviders[config.provider].adapter.transcription(config, input.audio, input.language, deadline(aiCapabilityLimits.transcriptionMs, input.abortSignal))
}

/** Creates one image from a prompt: a raster image within the tutor's inline image size, as a data URL and as bytes. */
export async function createImage(config: NonNullable<AiMedia['image']>, prompt: string, signal: AbortSignal) {
  const result = await generateImages({
    type: 'image', api: 'pi-image', provider: config.provider, id: config.model, name: config.model, baseUrl: config.baseURL,
    input: ['text'], output: ['image'], cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
  }, { input: [{ type: 'text', text: prompt }] }, {
    apiKey: config.apiKey, fetch: guardedFetch, signal: deadline(aiCapabilityLimits.imageMs, signal),
  })
  if (result.stopReason !== 'stop') throw new AiProviderError()
  const image = result.output.find(part => part.type === 'image')
  const inline = image && inlineTutorImage(`data:${image.mimeType};base64,${image.data}`)
  if (!inline) throw new AiProviderError()
  return {
    src: `data:${inline.mimeType};base64,${inline.data}`,
    bytes: Uint8Array.from(atob(inline.data), character => character.charCodeAt(0)),
  }
}
