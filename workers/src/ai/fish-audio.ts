import { speechClipFormat } from '@testready/shared'
import { pace, postAudio, readAudio, readTranscript, type AudioEndpoint } from './audio'
import { authHeaders } from './model'

const headers = (config: AudioEndpoint) => ({ ...authHeaders(config.provider, config.apiKey), model: config.model })

export const fishAudio = {
  async speech(config: AudioEndpoint, text: string, language: string, signal: AbortSignal) {
    const response = await postAudio(`${config.endpoint}/tts`, headers(config), signal, {
      text, format: 'mp3', reference_id: config.voice ?? undefined, language, prosody: pace(config) && { speed: pace(config) },
    })
    return readAudio(response, 'audio/mpeg')
  },

  async transcription(config: AudioEndpoint, audio: Uint8Array, language: string, signal: AbortSignal) {
    const form = new FormData()
    form.append('audio', new Blob([audio.slice()], { type: speechClipFormat.type }), `audio.${speechClipFormat.extension}`)
    form.append('language', language)
    form.append('ignore_timestamps', 'true')
    return readTranscript(await postAudio(`${config.endpoint}/asr`, headers(config), signal, form))
  },
}
