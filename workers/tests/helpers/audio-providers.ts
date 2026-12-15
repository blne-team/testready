import { http } from 'msw'
import { hostedAiProviders } from '@testready/shared'

export const openAiAudioEndpoint = hostedAiProviders.openai.baseURL
export const googleAudioEndpoint = hostedAiProviders.google.baseURL
export const otherAudioKey = 'test-audio-key'

/** OpenAI and Google speech and transcription, for the tests of those providers, which add its handlers to the network. */
class AudioProviders {
  calls: { path: string; key: string | null; body: unknown }[] = []

  reset() {
    this.calls = []
  }

  handlers() {
    return [
      http.post(`${openAiAudioEndpoint}/audio/speech`, async ({ request }) => {
        this.calls.push({ path: 'openai speech', key: request.headers.get('Authorization'), body: await request.json() })
        return new Response(new Uint8Array([1, 2, 3]))
      }),
      http.post(`${openAiAudioEndpoint}/audio/transcriptions`, async ({ request }) => {
        const form = await request.formData()
        this.calls.push({ path: 'openai transcription', key: request.headers.get('Authorization'), body: {
          language: form.get('language'), model: form.get('model'), fileType: (form.get('file') as File).type,
        } })
        return Response.json({ text: 'OpenAI transcription' })
      }),
      http.post(`${googleAudioEndpoint}/models/:model`, async ({ request }) => {
        this.calls.push({ path: 'google speech', key: request.headers.get('x-goog-api-key'), body: await request.json() })
        return Response.json({ candidates: [{ content: { parts: [{ inlineData: { data: 'AQACAA==', mimeType: 'audio/L16;rate=24000' } }] } }] })
      }),
      http.post(`${googleAudioEndpoint}/interactions`, async ({ request }) => {
        this.calls.push({ path: 'google transcription', key: request.headers.get('x-goog-api-key'), body: await request.json() })
        return Response.json({ steps: [{ content: [{ type: 'text', text: 'Google transcription' }] }] })
      }),
    ]
  }
}

export const audioProviders = new AudioProviders()
