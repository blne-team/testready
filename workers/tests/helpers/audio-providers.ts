import { http } from 'msw'

export const openAiAudioEndpoint = 'https://openai-audio.example/v1'
export const googleAudioEndpoint = 'https://google-audio.example/v1beta'
export const otherAudioKey = 'test-audio-key'

export const audioCalls: { path: string; key: string | null; body: unknown }[] = []

export function audioProviderHandlers() {
  return [
    http.post(`${openAiAudioEndpoint}/audio/speech`, async ({ request }) => {
      audioCalls.push({ path: 'openai speech', key: request.headers.get('Authorization'), body: await request.json() })
      return new Response(new Uint8Array([1, 2, 3]))
    }),
    http.post(`${openAiAudioEndpoint}/audio/transcriptions`, async ({ request }) => {
      const form = await request.formData()
      audioCalls.push({ path: 'openai transcription', key: request.headers.get('Authorization'), body: {
        language: form.get('language'), model: form.get('model'), fileType: (form.get('file') as File).type,
      } })
      return Response.json({ text: 'OpenAI transcription' })
    }),
    http.post(`${googleAudioEndpoint}/models/:model`, async ({ request }) => {
      audioCalls.push({ path: 'google speech', key: request.headers.get('x-goog-api-key'), body: await request.json() })
      return Response.json({ candidates: [{ content: { parts: [{ inlineData: { data: 'AQACAA==', mimeType: 'audio/L16;rate=24000' } }] } }] })
    }),
    http.post(`${googleAudioEndpoint}/interactions`, async ({ request }) => {
      audioCalls.push({ path: 'google transcription', key: request.headers.get('x-goog-api-key'), body: await request.json() })
      return Response.json({ steps: [{ content: [{ type: 'text', text: 'Google transcription' }] }] })
    }),
  ]
}
