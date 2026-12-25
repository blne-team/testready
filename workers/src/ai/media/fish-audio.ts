import { speechClipFormat } from '@testready/shared'
import { AiProviderError } from '../../platform/web/http'
import { pace, postAudio, readAudio, readTranscript, type AudioAdapter, type AudioEndpoint } from './audio'
import { authHeaders } from '../text/model'
import { timedSpeechOf } from './timed-speech'

const headers = (config: AudioEndpoint) => ({ ...authHeaders(config.provider, config.apiKey), model: config.model })

/** The bitrate of timed speech, which arrives as base64 the Worker decodes: enough for a voice, at half the work. */
const timedBitrate = 64

export const fishAudio: AudioAdapter = {
  async speech(config, { text, language, timed }, signal) {
    const speed = pace(config)
    const response = await postAudio(`${config.endpoint}/tts${timed ? '/stream/with-timestamp' : ''}`, headers(config), signal, {
      text, format: 'mp3', reference_id: config.voice ?? undefined, language, prosody: speed && { speed }, mp3_bitrate: timed ? timedBitrate : undefined,
    })
    return timed ? timedSpeechOf(text, await response.text().catch(() => { throw new AiProviderError() })) : readAudio(response, 'audio/mpeg')
  },

  async transcription(config, audio, language, signal) {
    const form = new FormData()
    form.append('audio', new Blob([audio.slice()], { type: speechClipFormat.type }), `audio.${speechClipFormat.extension}`)
    form.append('language', language)
    form.append('ignore_timestamps', 'true')
    return readTranscript(await postAudio(`${config.endpoint}/asr`, headers(config), signal, form))
  },
}
