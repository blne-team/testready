import { z } from 'zod'
import { speechClipFormat, speechLimits, type AiProviderFor, type ClipTimes } from '@testready/shared'
import { wavHeader } from './wav'
import { authHeaders, guardedFetch } from '../text/model'
import { fromBase64, toBase64 } from '../../platform/crypto/digest'
import { AiProviderError } from '../../platform/web/http'

/**
 * A speech or transcription request's provider, endpoint, key, model and, for speech, voice and pace (a multiple of the
 * voice's own, sent only when it differs and the provider takes one).
 */
export type AudioEndpoint = { provider: AiProviderFor<'speech' | 'transcription'>; endpoint: string; apiKey: string; model: string; voice: string | null; speed?: number }

/** What a speech request says: `text` in `language` (a BCP 47 tag), with the times of its words when `timed`. */
interface SpeechRequest { text: string; language: string; timed: boolean }
/** Speech a provider made, with the times of its words, or null when they were not asked for, not given or cannot be trusted. */
export interface Speech { audio: Uint8Array<ArrayBuffer>; mediaType: string; times: ClipTimes | null }

/** One provider's API for speech and transcription; every provider answers alike, whatever its API gives. */
export interface AudioAdapter {
  speech(config: AudioEndpoint, request: SpeechRequest, signal: AbortSignal): Promise<Speech>
  /** `language` is a primary language subtag. */
  transcription(config: AudioEndpoint, audio: Uint8Array, language: string, signal: AbortSignal): Promise<string>
}

/** The pace of `config` when it is not the voice's own. */
export const pace = (config: AudioEndpoint) => config.speed === undefined || config.speed === speechLimits.speed.normal ? undefined : config.speed

export async function postAudio(url: string, headers: Record<string, string>, signal: AbortSignal, body: FormData | object) {
  const response = await guardedFetch(url, {
    method: 'POST', signal,
    headers: body instanceof FormData ? headers : { ...headers, 'Content-Type': 'application/json' },
    body: body instanceof FormData ? body : JSON.stringify(body),
  }).catch(() => { throw new AiProviderError() })
  if (!response.ok) {
    await response.body?.cancel()
    throw new AiProviderError(response.status)
  }
  return response
}

export async function readAudio(response: Response, mediaType: string): Promise<Speech> {
  const bytes = await response.arrayBuffer().catch(() => { throw new AiProviderError() })
  return { audio: new Uint8Array(bytes), mediaType, times: null }
}

async function readJson<T>(response: Response, schema: z.ZodType<T>) {
  const result = schema.safeParse(await response.json().catch(() => null))
  if (!result.success) throw new AiProviderError()
  return result.data
}

const textResponse = z.object({ text: z.string() })

export async function readTranscript(response: Response) {
  return (await readJson(response, textResponse)).text.trim()
}

export const openAiAudio: AudioAdapter = {
  async speech(config, { text }, signal) {
    const response = await postAudio(`${config.endpoint}/audio/speech`, authHeaders(config.provider, config.apiKey), signal, {
      model: config.model, input: text, voice: config.voice, response_format: 'mp3', speed: pace(config),
    })
    return readAudio(response, 'audio/mpeg')
  },
  async transcription(config, audio, language, signal) {
    const form = new FormData()
    form.append('file', new Blob([audio.slice()], { type: speechClipFormat.type }), `audio.${speechClipFormat.extension}`)
    form.append('model', config.model)
    form.append('language', language)
    form.append('response_format', 'json')
    return readTranscript(await postAudio(`${config.endpoint}/audio/transcriptions`, authHeaders(config.provider, config.apiKey), signal, form))
  },
}

const googleSpeechResponse = z.object({
  candidates: z.array(z.object({ content: z.object({ parts: z.array(z.object({
    inlineData: z.object({ data: z.base64(), mimeType: z.string() }).optional(),
  })) }) })),
})
const googleTranscriptResponse = z.object({
  steps: z.array(z.object({ content: z.array(z.object({ type: z.string(), text: z.string().optional() })).optional() })),
})
const googlePcmRate = 24_000

export const googleAudio: AudioAdapter = {
  async speech(config, { text, language }, signal) {
    const response = await postAudio(`${config.endpoint}/models/${encodeURIComponent(config.model)}:generateContent`, authHeaders(config.provider, config.apiKey), signal, {
      contents: [{ role: 'user', parts: [{ text }] }],
      generationConfig: {
        responseModalities: ['AUDIO'],
        speechConfig: { languageCode: language, voiceConfig: { prebuiltVoiceConfig: { voiceName: config.voice ?? undefined } } },
      },
    })
    const { candidates } = await readJson(response, googleSpeechResponse)
    const part = candidates.flatMap(candidate => candidate.content.parts).find(part => part.inlineData)?.inlineData
    if (!part) throw new AiProviderError()
    const bytes = fromBase64(part.data)
    if (part.mimeType === 'audio/wav') return { audio: bytes, mediaType: part.mimeType, times: null }
    if (!/^audio\/(?:l16|pcm)(?:;|$)/i.test(part.mimeType) || bytes.length % 2) throw new AiProviderError()
    const rate = /rate=(\d+)/.exec(part.mimeType)?.[1]
    const header = wavHeader(bytes.length / 2, rate ? Number(rate) : googlePcmRate)
    const audio = new Uint8Array(header.length + bytes.length)
    audio.set(header)
    audio.set(bytes, header.length)
    return { audio, mediaType: 'audio/wav', times: null }
  },
  async transcription(config, audio, _language, signal) {
    const response = await postAudio(`${config.endpoint}/interactions`, authHeaders(config.provider, config.apiKey), signal, {
      model: config.model, input: [{ type: 'audio', data: toBase64(audio.slice()), mime_type: speechClipFormat.type }],
    })
    const { steps } = await readJson(response, googleTranscriptResponse)
    return steps.flatMap(step => step.content ?? []).filter(part => part.type === 'text').map(part => part.text).join('').trim()
  },
}
