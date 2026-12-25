import { beforeAll, describe, expect, it } from 'vitest'
import { seedModelProfile } from './helpers/ai'
import { api, call } from './helpers/api'
import { fishAudioDouble, fishAudioKey, spokenAudio } from './helpers/fish-audio'
import { signedIn } from './helpers/fixtures'

beforeAll(() => seedModelProfile())

describe('read aloud', () => {
  const speak = (cookie: string, body: object) => call(`${api}/tools/speech`, { cookie, method: 'POST', body })
  const text = { text: 'A **series** circuit has one path [1].', locale: 'en' }

  it('needs speech.use and sends the text to the configured speech provider', async () => {
    expect((await speak((await signedIn('bob', { permissions: ['practice.view'] })).cookie, text)).status).toBe(403)
    const listener = await signedIn('alice', { permissions: ['speech.use'] })
    expect((await speak(listener.cookie, { ...text, locale: 'xx' })).status).toBe(400)
    expect((await speak(listener.cookie, { ...text, text: 'x'.repeat(4001) })).status).toBe(400)
    expect(fishAudioDouble.calls).toEqual([])

    const response = await speak(listener.cookie, text)
    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toBe('audio/mpeg')
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(spokenAudio)
    expect(fishAudioDouble.calls).toEqual([{
      path: 'tts', model: 's2.1-pro', key: `Bearer ${fishAudioKey}`,
      body: { text: text.text, format: 'mp3', reference_id: 'test-voice', language: 'en' },
    }])
  })

  it('reports a provider failure without returning audio', async () => {
    const listener = await signedIn('alice', { permissions: ['speech.use'] })
    fishAudioDouble.available = false
    const response = await speak(listener.cookie, text)
    expect(response.status).toBe(502)
    expect(await response.json()).toEqual({ error: 'ai_completion_failed' })
    expect(fishAudioDouble.calls).toHaveLength(1)
  })
})
