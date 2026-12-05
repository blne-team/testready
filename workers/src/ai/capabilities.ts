import { generateImages } from '@earendil-works/pi-ai/api/pi-image'
import { z } from 'zod'
import { aiCapabilities, aiCapabilityLimits, hostedAiProviders, type AiCapability } from '@testready/shared'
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
export type AiMedia = ReturnType<typeof configuredMedia>
declare module 'hono' {
  interface ContextVariableMap { aiMedia: AiMedia }
}

export function configuredMedia(env: Bindings) {
  try {
    const config = configuration.parse(JSON.parse(env.AI_CAPABILITIES ?? '{}'))
    const bindings = env as unknown as Record<string, unknown>
    function withKey<T extends { apiKeySecret: string }>(setting: T | undefined) {
      const key = setting && bindings[setting.apiKeySecret]
      return setting && typeof key === 'string' && key ? { ...setting, apiKey: key } : undefined
    }
    return { speech: withKey(config.speech), transcription: withKey(config.transcription), image: withKey(config.image) }
  } catch {
    console.error('TestReady AI capabilities configuration is invalid')
    return { speech: undefined, transcription: undefined, image: undefined }
  }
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

export async function createImages(config: NonNullable<AiMedia['image']>, prompt: string, signal: AbortSignal) {
  const result = await generateImages({
    type: 'image', api: 'pi-image', provider: config.provider, id: config.model, name: config.model, baseUrl: config.baseURL,
    input: ['text'], output: ['image'], cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
  }, { input: [{ type: 'text', text: prompt }] }, {
    apiKey: config.apiKey, fetch: guardedFetch, signal: deadline(aiCapabilityLimits.imageMs, signal),
  })
  if (result.stopReason !== 'stop') throw new AiProviderError()
  return result.output.filter(part => part.type === 'image')
}
