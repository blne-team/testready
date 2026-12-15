import { http } from 'msw'

/** Fish Audio API root used by the adapter; the double serves text-to-speech and speech-to-text. */
const fishAudio = 'https://api.fish.audio/v1'
/** The key the Fish Audio double accepts, which the test site's media capabilities store. */
export const fishAudioKey = 'test-fish-key'
export const transcript = 'How does the turns ratio change voltage?'
/** An MP3 frame header followed by padding, standing in for synthesized speech. */
export const spokenAudio = new Uint8Array([0x49, 0x44, 0x33, 0x04, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00])

interface FishAudioCall {
  path: 'tts' | 'asr'
  model: string | null
  key: string | null
  body: Record<string, unknown> | { language: string | null; ignoreTimestamps: string | null; audioBytes: number }
}

class FishAudio {
  calls: FishAudioCall[] = []
  available = true
  private pendingChanges: (() => Promise<unknown>)[] = []

  reset() {
    this.calls = []
    this.available = true
    this.pendingChanges = []
  }

  /** Runs `change` while the next Fish Audio request is in flight, as a concurrent request would. */
  duringNextRequest(change: () => Promise<unknown>) {
    this.pendingChanges.push(change)
  }

  handlers() {
    const authorized = (request: { headers: Headers }) => request.headers.get('Authorization') === `Bearer ${fishAudioKey}`
    return [
      http.post(`${fishAudio}/tts`, async ({ request }) => {
        const body = await request.json() as Record<string, unknown>
        this.calls.push({ path: 'tts', model: request.headers.get('model'), key: request.headers.get('Authorization'), body })
        await this.pendingChanges.shift()?.()
        if (!authorized(request)) return Response.json({ status: 401, message: 'Invalid key', reason: null }, { status: 401 })
        if (!this.available) return Response.json({ status: 503, message: 'High load', reason: null }, { status: 503 })
        return new Response(spokenAudio, { headers: { 'Content-Type': 'audio/mpeg' } })
      }),
      http.post(`${fishAudio}/asr`, async ({ request }) => {
        const form = await request.formData()
        const audio = form.get('audio') as File | null
        this.calls.push({
          path: 'asr', model: request.headers.get('model'), key: request.headers.get('Authorization'),
          body: { language: form.get('language') as string | null, ignoreTimestamps: form.get('ignore_timestamps') as string | null, audioBytes: audio?.size ?? 0 },
        })
        await this.pendingChanges.shift()?.()
        if (!authorized(request)) return Response.json({ status: 401, message: 'Invalid key', reason: null }, { status: 401 })
        const header = new TextDecoder().decode((await audio!.arrayBuffer()).slice(0, 4))
        if (header !== 'OggS') return Response.json({ status: 400, message: 'Unsupported audio', reason: null }, { status: 400 })
        return Response.json({ text: ` ${transcript} `, duration: 1.6, segments: [] })
      }),
    ]
  }
}

export const fishAudioDouble = new FishAudio()
