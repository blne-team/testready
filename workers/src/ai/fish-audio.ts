import type { SpeechModelV4, SpeechModelV4CallOptions, TranscriptionModelV4, TranscriptionModelV4CallOptions } from '@ai-sdk/provider'
import {
  convertBase64ToUint8Array, createBinaryResponseHandler, createJsonErrorResponseHandler, createJsonResponseHandler,
  postFormDataToApi, postJsonToApi, type FetchFunction,
} from '@ai-sdk/provider-utils'
import { z } from 'zod'

/**
 * Fish Audio (https://docs.fish.audio) as AI SDK speech and transcription models.
 * The official `fish-audio` package targets Node.js, so the Worker calls the HTTP API through the SDK's request helpers.
 */
export interface FishAudioSettings {
  apiKey: string
  baseURL?: string
  fetch?: FetchFunction
}

const defaultBaseURL = 'https://api.fish.audio/v1'
const speechFormats = { mp3: 'audio/mpeg', wav: 'audio/wav', opus: 'audio/ogg', pcm: 'audio/pcm' } as const
type SpeechFormat = keyof typeof speechFormats

const failedResponseHandler = createJsonErrorResponseHandler({
  errorSchema: z.object({ status: z.number().optional(), message: z.string().optional(), reason: z.string().nullish() }),
  errorToMessage: error => error.message ?? error.reason ?? 'Fish Audio request failed',
})

const transcriptionSchema = z.object({
  text: z.string(),
  duration: z.number().optional(),
  language: z.string().optional(),
  segments: z.array(z.object({ text: z.string(), start: z.number(), end: z.number() })).optional(),
})

export function fishAudioSpeechMediaType(format: string | undefined) {
  return speechFormats[(format ?? 'mp3') as SpeechFormat] ?? speechFormats.mp3
}

export function createFishAudio({ apiKey, baseURL = defaultBaseURL, fetch }: FishAudioSettings) {
  const headers = (model: string) => ({ Authorization: `Bearer ${apiKey}`, model })

  function speech(modelId: string): SpeechModelV4 {
    return {
      specificationVersion: 'v4', provider: 'fish-audio', modelId,
      async doGenerate({ text, voice, outputFormat, speed, language, abortSignal }: SpeechModelV4CallOptions) {
        const format: SpeechFormat = outputFormat && outputFormat in speechFormats ? outputFormat as SpeechFormat : 'mp3'
        const body = {
          text, format, ...(voice && { reference_id: voice }), ...(language && { language }),
          ...(speed !== undefined && { prosody: { speed } }),
        }
        const { value: audio, responseHeaders } = await postJsonToApi({
          url: `${baseURL}/tts`, headers: headers(modelId), body, abortSignal, fetch,
          failedResponseHandler, successfulResponseHandler: createBinaryResponseHandler(),
        })
        const warnings = outputFormat && !(outputFormat in speechFormats)
          ? [{ type: 'unsupported' as const, feature: 'outputFormat', details: `Fish Audio returns ${format}.` }] : []
        return { audio, warnings, request: { body }, response: { timestamp: new Date(), modelId, headers: responseHeaders } }
      },
    }
  }

  function transcription(modelId: string): TranscriptionModelV4 {
    return {
      specificationVersion: 'v4', provider: 'fish-audio', modelId,
      async doGenerate({ audio, mediaType, providerOptions, abortSignal }: TranscriptionModelV4CallOptions) {
        const bytes = typeof audio === 'string' ? convertBase64ToUint8Array(audio) : audio
        const formData = new FormData()
        formData.append('audio', new Blob([bytes], { type: mediaType }), 'audio')
        const language = providerOptions?.fishAudio?.language
        if (typeof language === 'string') formData.append('language', language)
        formData.append('ignore_timestamps', 'false')
        const { value, responseHeaders } = await postFormDataToApi({
          url: `${baseURL}/asr`, headers: headers(modelId), formData, abortSignal, fetch,
          failedResponseHandler, successfulResponseHandler: createJsonResponseHandler(transcriptionSchema),
        })
        return {
          text: value.text,
          segments: (value.segments ?? []).map(segment => ({ text: segment.text, startSecond: segment.start, endSecond: segment.end })),
          language: value.language,
          durationInSeconds: value.duration,
          warnings: [],
          response: { timestamp: new Date(), modelId, headers: responseHeaders },
        }
      },
    }
  }

  return { speech, transcription }
}
