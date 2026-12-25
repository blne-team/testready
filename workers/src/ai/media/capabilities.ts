import PQueue from 'p-queue'
import { generateImages } from '@earendil-works/pi-ai/api/pi-image'
import { aiAudioProbe, aiCapabilities, aiCapabilityLimits, aiUsageEstimate, inlineTutorImage, newId, speechVoice, timesWords, type AiCapability, type AiMediaSetting, type AiProviderFor, type AiSpeechVoice } from '@testready/shared'
import { authorize } from '../../access/access'
import type { Bindings, RequestContext } from '../../platform/web/http'
import { read, readAlone, type Read } from '../../platform/storage/reads'
import { fishAudio } from './fish-audio'
import { googleAudio, openAiAudio, type AudioAdapter } from './audio'
import { guardedFetch } from '../text/model'
import { admitRequest, type AiAdmission } from '../text/burst'
import { transcriptionProbe } from './transcription-probe'
import { approvedEndpoint, openCredential, sealedCredentialColumns, type SealedCredential } from '../text/credentials'
import { fromBase64 } from '../../platform/crypto/digest'
import { AiProviderError } from '../../platform/web/http'

/** The adapter that speaks each speech and transcription provider's API. */
const audioAdapters = { 'fish-audio': fishAudio, openai: openAiAudio, google: googleAudio } satisfies Record<AiProviderFor<'speech' | 'transcription'>, AudioAdapter>

/**
 * A media capability as an organization configures it (`ai_media_settings`): its provider, model, voice and, for speech, the
 * voices of particular languages (`ai_speech_voices`), and its key.
 */
interface MediaSetting<C extends AiCapability> {
  endpoint: string
  provider: AiProviderFor<C>
  model: string
  voice: string | null
  voices: AiSpeechVoice[]
  /** Opens the capability's key, for a request to its provider. */
  apiKey(): Promise<string>
}

/** The media capabilities an organization offers: each one configured on an endpoint the deployment still approves. */
export type AiMedia = { [C in AiCapability]?: MediaSetting<C> }

declare module 'hono' {
  interface ContextVariableMap { aiMedia?: Promise<AiMedia> }
}

type MediaRow = SealedCredential & { capability: AiCapability; provider: AiProviderFor<AiCapability>; model: string; voice: string | null; voices: string }

/** The column `voices` of a media setting `m`: the voices of particular languages as a JSON array, speech's only. */
export const mediaVoicesColumn = `CASE m.capability WHEN 'speech' THEN (SELECT json_group_array(json_object('language', language, 'voice', voice, 'speed', speed))
  FROM (SELECT language, voice, speed FROM ai_speech_voices WHERE organization_id = m.organization_id ORDER BY language)) ELSE '[]' END AS voices`

/** The read of an organization's media capabilities, with their sealed keys. */
function mediaRead(env: Bindings, organization: string): Read<AiMedia> {
  return read(env.DB.prepare(`SELECT m.capability, m.provider, m.model, m.voice, ${mediaVoicesColumn}, ${sealedCredentialColumns('c')}
    FROM ai_media_settings m JOIN ai_credentials c ON c.organization_id = m.organization_id AND c.id = m.credential_id WHERE m.organization_id = ?`).bind(organization), (rows: MediaRow[]) => Object.fromEntries(rows
    .filter(row => approvedEndpoint(env, row))
    .map(row => [row.capability, { ...row, voices: JSON.parse(row.voices) as AiSpeechVoice[], apiKey: () => openCredential(env, row) }])) as AiMedia)
}

/** The read of the media capabilities an organization offers, as its members' sessions report them. */
export const offeredCapabilitiesRead = (env: Bindings, organization: string): Read<AiCapability[]> => {
  const media = mediaRead(env, organization)
  return read(media.statement, rows => aiCapabilities.filter(capability => media.value(rows)[capability]))
}

/** The organization's media capabilities, read once per request when a route first needs them. */
export function siteMedia(c: RequestContext): Promise<AiMedia> {
  let media = c.get('aiMedia')
  if (!media) c.set('aiMedia', media = readAlone(mediaRead(c.env, c.get('scope').organization)))
  return media
}

const deadline = (milliseconds: number, signal: AbortSignal) => AbortSignal.any([signal, AbortSignal.timeout(milliseconds)])

/** Every media call, including a configuration test, needs the member's burst admission. */
type AdmittedMedia<C extends AiCapability> = MediaSetting<C> & { admission: AiAdmission }

/**
 * Admits `setting` for the member who made the request when they are within the AI burst limit, counting the
 * request; null when the limit refuses. One admission covers the provider calls one request makes with it, such as a
 * lesson's narration clips or a recording's segments.
 */
export async function admitMedia<C extends AiCapability>(c: RequestContext, setting: MediaSetting<C>): Promise<AdmittedMedia<C> | null> {
  const admission = await admitRequest(c)
  return admission ? { ...setting, admission } : null
}

const audioRequest = async (setting: MediaSetting<'speech' | 'transcription'>) => ({ ...setting, apiKey: await setting.apiKey() })

/**
 * Says `text` in `language` (a BCP 47 tag) with the site's speech provider, in the voice and at the pace it sets for that
 * language. With `timed`, the speech comes with the times of its words where the provider times the language reliably.
 */
export async function synthesizeSpeech(setting: AdmittedMedia<'speech'>, input: { text: string; language: string; timed?: boolean; abortSignal: AbortSignal }) {
  const { text, language, timed = false } = input
  const endpoint = { ...await audioRequest(setting), ...speechVoice(setting, language) }
  return audioAdapters[setting.provider].speech(endpoint, { text, language, timed: timed && timesWords(setting.provider, language) },
    deadline(aiCapabilityLimits.speechMs, input.abortSignal))
}

/**
 * Transcribes speech in the language of `locale` (a BCP 47 tag; providers take its primary language subtag) with the
 * site's transcription provider.
 */
export async function transcribeAudio(setting: AdmittedMedia<'transcription'>, input: { audio: Uint8Array; locale: string; abortSignal: AbortSignal }) {
  return audioAdapters[setting.provider].transcription(await audioRequest(setting), input.audio, input.locale.split('-')[0]!,
    deadline(aiCapabilityLimits.transcriptionMs, input.abortSignal))
}

/**
 * Use the same adapters, settings and deadlines as a learner. A successful probe must produce speech or text; speech is
 * tried in its default voice and in each language's voice at its pace.
 */
export async function probeAudio(setting: AiMediaSetting, apiKey: string, admission: AiAdmission, abortSignal: AbortSignal) {
  const { provider, capability } = setting
  if (!(provider in audioAdapters)) throw new AiProviderError()
  const audio: AdmittedMedia<'speech' | 'transcription'> = { ...setting, provider: provider as keyof typeof audioAdapters, apiKey: async () => apiKey, admission }
  const { text, language } = aiAudioProbe
  if (capability === 'speech') {
    const tries = [{ setting: { ...audio, voices: [] }, language }, ...setting.voices.map(voice => ({ setting: audio, language: voice.language }))]
    for (const attempt of tries) {
      const result = await synthesizeSpeech(attempt.setting, { text, language: attempt.language, abortSignal })
      if (!result.audio.length) throw new AiProviderError()
    }
  } else {
    const transcript = await transcribeAudio(audio, { audio: transcriptionProbe(), locale: language, abortSignal })
    if (!transcript) throw new AiProviderError()
  }
}

/** Estimated daily allowance cost for audio and transcript when the provider reports no token usage. */
export const transcriptionTokens = (durationMs: number, text: string) =>
  Math.ceil(durationMs / 1000 * aiUsageEstimate.audioTokensPerSecond + text.length / aiUsageEstimate.charsPerToken)

/** Creates one image from a prompt: a raster image within the tutor's inline image size, as a data URL and as bytes. */
async function createImage(setting: AdmittedMedia<'image'>, prompt: string, signal: AbortSignal) {
  const result = await generateImages({
    type: 'image', api: 'pi-image', provider: setting.provider, id: setting.model, name: setting.model, baseUrl: setting.endpoint,
    input: ['text'], output: ['image'], cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
  }, { input: [{ type: 'text', text: prompt }] }, {
    apiKey: await setting.apiKey(), fetch: guardedFetch, signal: deadline(aiCapabilityLimits.imageMs, signal),
  })
  if (result.stopReason !== 'stop') throw new AiProviderError()
  const image = result.output.find(part => part.type === 'image')
  const inline = image && inlineTutorImage(`data:${image.mimeType};base64,${image.data}`)
  if (!inline) throw new AiProviderError()
  return {
    src: `data:${inline.mimeType};base64,${inline.data}`,
    bytes: fromBase64(inline.data),
  }
}

/** Why no image was generated: the account may not generate images, the site has no image provider, or the burst limit refused. */
export type ImageRefusal = 'not_allowed' | 'unavailable' | 'rate_limited'

/**
 * Why the request's account cannot generate images with the site's image provider, or null when it can: the check
 * `generateImage` makes first, and a tutor run makes before offering its image tool.
 */
async function imageGenerationRefusal(c: RequestContext): Promise<Exclude<ImageRefusal, 'rate_limited'> | null> {
  const scope = c.get('scope')
  if (!(await authorize(scope, 'images.generate', scope.organization)).allowed) return 'not_allowed'
  return (await siteMedia(c)).image ? null : 'unavailable'
}

/**
 * Generates an image from `prompt` for the request's account and stores it under a new id with `store`, its kind's own
 * store: the one path by which an image a model makes becomes a stored file, for the tutor's board images and an
 * author's lesson images alike. Answers the image as a data URL with its id and what `store` answered (nothing without a
 * `store`, for an image only shown with a reply), or why none was made.
 */
export async function generateImage<T>(c: RequestContext, prompt: string, signal: AbortSignal,
  store?: (id: string, bytes: Uint8Array) => Promise<T>): Promise<ImageRefusal | { id: string; src: string; stored: T | undefined }> {
  const refused = await imageGenerationRefusal(c)
  if (refused) return refused
  const setting = await admitMedia(c, (await siteMedia(c)).image!)
  if (!setting) return 'rate_limited'
  const image = await createImage(setting, prompt, signal)
  const id = newId()
  return { id, src: image.src, stored: await store?.(id, image.bytes) }
}

/**
 * Runs `task` on each item (a provider request each), at most `limit` at a time, and stops starting tasks once one fails.
 * Answers the first failure, after the tasks already started have settled.
 */
export async function runMediaQueue<T>(items: readonly T[], limit: number, task: (item: T) => Promise<void>) {
  const queue = new PQueue({ concurrency: limit, autoStart: false })
  let failure: { error: unknown } | undefined
  for (const item of items) {
    void queue.add(async () => {
      try {
        await task(item)
      } catch (error) {
        failure ??= { error }
        queue.pause()
        queue.clear()
      }
    })
  }
  queue.start()
  await queue.onIdle()
  return failure
}
