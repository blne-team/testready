import { postAudio, readAudio, readTranscript, type AudioEndpoint } from './audio'

const headers = (config: AudioEndpoint) => ({ Authorization: `Bearer ${config.apiKey}`, model: config.model })

export const fishAudio = {
  async speech(config: AudioEndpoint, text: string, language: string, signal: AbortSignal) {
    const response = await postAudio(`${config.baseURL}/tts`, headers(config), signal, {
      text, format: 'mp3', reference_id: config.voice, language,
    })
    return readAudio(response, 'audio/mpeg')
  },

  async transcription(config: AudioEndpoint, audio: Uint8Array, language: string, signal: AbortSignal) {
    const form = new FormData()
    form.append('audio', new Blob([audio.slice()], { type: 'audio/wav' }), 'audio.wav')
    form.append('language', language)
    form.append('ignore_timestamps', 'true')
    return readTranscript(await postAudio(`${config.baseURL}/asr`, headers(config), signal, form))
  },
}
