import { http } from 'msw'
import { createExecutionContext } from 'cloudflare:test'
import app from '../src/app'
import { synthesizeSpeech, transcribeAudio } from '../src/ai/capabilities'
import { HostedAiConfiguration } from '../src/ai/settings'
import { audioProviders, googleAudioEndpoint, openAiAudioEndpoint, otherAudioKey } from './helpers/audio-providers'
import { env } from 'cloudflare:workers'
import { beforeAll, beforeEach, describe, expect, it, onTestFinished } from 'vitest'
import { aiAudioProbe, aiTraceRetentionLimits, hostedAiProviders, newId, speechClipDuration, speechClipFormat } from '@testready/shared'
import { addCredential, aiConfiguration, keepSiteDefault, seedModelProfile, storeCredential, useModelProvider } from './helpers/ai'
import { account, api, call, json, manage, origin } from './helpers/api'
import { fishAudioDouble, fishAudioKey, spokenAudio } from './helpers/fish-audio'
import { auditEvents, owner, signedIn, searching, sql } from './helpers/fixtures'
import { generatedImage, imageProvider, imageProviderEndpoint, imageProviderKey } from './helpers/image-provider'
import { modelProvider } from './helpers/model-provider'
import { network } from './helpers/network'
import { askSearchTutor, scriptTool } from './helpers/tutor'

const setPreference = (cookie: string, body: object) => call(`${api}/account/preferences`, { cookie, method: 'PUT', body })

beforeAll(() => seedModelProfile())
beforeEach(() => {
  audioProviders.reset()
  network.use(...audioProviders.handlers())
})

describe('account AI settings', () => {
  it('reports the site\'s configured capabilities and retention period to every visitor, and the account\'s preference', async () => {
    const learner = await signedIn('alice')
    for (const cookie of [learner.cookie, undefined]) {
      expect((await json(await call(`${api}/auth/session`, { cookie }))).site.ai).toEqual({ capabilities: ['speech', 'transcription', 'image'], traceRetentionDays: 30 })
    }
    const signedInAccount = await account(learner.cookie)
    expect(signedInAccount).toMatchObject({ preferences: { saveAiConversations: true } })
    expect(signedInAccount).not.toHaveProperty('aiCapabilities')
  })

  it('requires a session to change the preference', async () => {
    expect((await setPreference('', { saveAiConversations: false })).status).toBe(401)
  })
})

describe('read aloud', () => {
  const speak = (cookie: string, body: object) => call(`${api}/tools/speech`, { cookie, method: 'POST', body })
  const text = { text: 'A **series** circuit has one path [1].', locale: 'en' }

  it('needs speech.use and sends the text to the configured speech provider', async () => {
    expect((await speak((await signedIn('bob', { permissions: searching })).cookie, text)).status).toBe(403)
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

describe('AI deployment settings', () => {
  it('fail every request that reads them when they are malformed, instead of turning a feature off', async () => {
    const configuration = (overrides: Partial<typeof env>) => HostedAiConfiguration.manage({ ...env, ...overrides } as typeof env)
    await expect(configuration({ CONFIG_ENCRYPTION_KEY: 'short' })).rejects.toThrow('CONFIG_ENCRYPTION_KEY')
    await expect(configuration({ AI_ALLOWED_ENDPOINTS: 'http://insecure.example' })).rejects.toThrow('AI_ALLOWED_ENDPOINTS')
  })
})

describe('media capabilities', () => {
  const speak = (cookie: string) => call(`${api}/tools/speech`, { cookie, method: 'POST', body: { text: 'Read this.', locale: 'en' } })
  const capabilities = async () => (await json(await call(`${api}/auth/session`))).site.ai.capabilities
  const saveMedia = async (cookie: string, capability: string, body: object) =>
    manage(cookie, `/ai/media/${capability}`, 'PUT', { revision: (await aiConfiguration(cookie)).revision, voice: null, voices: [], ...body })
  /** Puts the file's media capabilities back as they were once the current test finishes, for tests that change them. */
  async function restoreMedia() {
    const { results } = await env.DB.prepare('SELECT capability, provider, credential_id, model, voice FROM ai_media_settings').all()
    onTestFinished(async () => {
      await sql('DELETE FROM ai_speech_voices')
      await sql('DELETE FROM ai_media_settings')
      for (const row of results) {
        await sql('INSERT INTO ai_media_settings (capability, provider, credential_id, model, voice) VALUES (?, ?, ?, ?, ?)',
          row.capability, row.provider, row.credential_id, row.model, row.voice)
      }
    })
  }

  it('are configured in Manage → AI with a stored key, which stays while a capability uses it', async () => {
    const staff = await owner()
    await restoreMedia()
    const reader = await signedIn('ai-reader', { role: 'manager', management: ['ai.config.read'] })
    const listener = await signedIn('alice', { permissions: ['speech.use'] })
    const { id: credentialId } = await addCredential(staff.cookie, { endpoint: openAiAudioEndpoint, apiKey: otherAudioKey })
    const speech = { provider: 'openai', credentialId, model: 'speech-model', voice: 'custom-voice' }
    expect((await saveMedia(reader.cookie, 'speech', speech)).status).toBe(403)
    expect((await saveMedia(staff.cookie, 'speech', { ...speech, provider: 'pi-image' })).status).toBe(400)
    expect((await saveMedia(staff.cookie, 'speech', { ...speech, credentialId: newId() })).status).toBe(400)
    expect((await saveMedia(staff.cookie, 'video', speech)).status).toBe(400)
    const saved = await json(await saveMedia(staff.cookie, 'speech', speech))
    expect(saved.media.find((setting: { capability: string }) => setting.capability === 'speech'))
      .toEqual({ capability: 'speech', provider: 'openai', credentialId, endpoint: openAiAudioEndpoint, model: 'speech-model', voice: 'custom-voice', voices: [] })
    expect(JSON.stringify(saved)).not.toContain(otherAudioKey)
    expect(audioProviders.calls).toEqual([{ path: 'openai speech', key: `Bearer ${otherAudioKey}`, body: {
      model: speech.model, input: aiAudioProbe.text, voice: speech.voice, response_format: 'mp3',
    } }])
    audioProviders.reset()

    expect(new Uint8Array(await (await speak(listener.cookie)).arrayBuffer())).toEqual(new Uint8Array([1, 2, 3]))
    expect(audioProviders.calls).toEqual([{ path: 'openai speech', key: `Bearer ${otherAudioKey}`, body: {
      model: 'speech-model', input: 'Read this.', voice: 'custom-voice', response_format: 'mp3',
    } }])
    expect(await json(await manage(staff.cookie, `/ai/credentials/${credentialId}?revision=${saved.revision}`, 'DELETE'), 409))
      .toEqual({ error: 'ai_credential_in_use' })

    // Without a voice, speech starts from its provider's.
    const defaulted = await json(await saveMedia(staff.cookie, 'speech', { ...speech, voice: null }))
    expect(defaulted.media.find((setting: { capability: string }) => setting.capability === 'speech').voice).toBe('alloy')
    expect(audioProviders.calls.at(-1)?.body).toMatchObject({ input: aiAudioProbe.text, voice: 'alloy' })
    const removed = await json(await manage(staff.cookie, `/ai/media/speech?revision=${defaulted.revision}`, 'DELETE'))
    expect(removed.media.map((setting: { capability: string }) => setting.capability)).not.toContain('speech')
    expect(await capabilities()).toEqual(['transcription', 'image'])
    expect(await json(await speak(listener.cookie), 503)).toEqual({ error: 'ai_unavailable' })
    expect((await manage(staff.cookie, `/ai/media/speech?revision=${removed.revision}`, 'DELETE')).status).toBe(404)
    await json(await manage(staff.cookie, `/ai/credentials/${credentialId}?revision=${removed.revision}`, 'DELETE'))
    const audited = (await auditEvents(staff.cookie)).filter(event => event.action.startsWith('ai.media_'))
    expect(audited.map(event => [event.action, event.targetId])).toEqual([
      ['ai.media_removed', 'speech'], ['ai.media_saved', 'speech'], ['ai.media_saved', 'speech'],
    ])
  })

  const fishRoot = hostedAiProviders['fish-audio'].baseURL
  const fish = (credentialId: string) => ({ provider: 'fish-audio', credentialId, model: 'test-audio' })

  it('say each language in the voice and at the pace set for it, tried before it is saved, and drop the voices with speech', async () => {
    const staff = await owner()
    await restoreMedia()
    const listener = await signedIn('alice', { permissions: ['speech.use'] })
    const { id: credentialId } = await addCredential(staff.cookie, { endpoint: openAiAudioEndpoint, apiKey: otherAudioKey })
    const speech = { provider: 'openai', credentialId, model: 'speech-model', voice: 'custom-voice' }
    const mandarin = { language: 'zh', voice: 'mandarin-voice', speed: 1.1 }
    for (const voices of [[mandarin, { ...mandarin, voice: 'other' }], [{ ...mandarin, language: 'xx' }], [{ ...mandarin, voice: ' ' }],
      [{ ...mandarin, speed: 2.5 }], [{ ...mandarin, speed: 1.13 }], [{ language: 'zh', voice: 'mandarin-voice' }]]) {
      expect((await saveMedia(staff.cookie, 'speech', { ...speech, voices })).status).toBe(400)
    }
    expect((await saveMedia(staff.cookie, 'transcription', { ...fish(credentialId), voices: [mandarin] })).status).toBe(400)
    // A provider that takes no pace speaks every language at its own.
    const google = await storeCredential(otherAudioKey, googleAudioEndpoint)
    expect((await saveMedia(staff.cookie, 'speech', { provider: 'google', credentialId: google, model: 'speech-model', voices: [mandarin] })).status).toBe(400)
    expect(audioProviders.calls).toEqual([])

    const french = { language: 'fr', voice: 'custom-voice', speed: 1 }
    const saved = await json(await saveMedia(staff.cookie, 'speech', { ...speech, voices: [mandarin, french] }))
    expect(saved.media.find((setting: { capability: string }) => setting.capability === 'speech').voices).toEqual([french, mandarin])
    // The default voice and each language's are tried, at their pace; a voice's own pace is not sent.
    const sent = () => audioProviders.calls.map(call => { const { voice, speed } = call.body as { voice: string; speed?: number }; return { voice, speed } })
    expect(sent()).toEqual([{ voice: 'custom-voice' }, { voice: 'custom-voice' }, { voice: 'mandarin-voice', speed: 1.1 }])
    audioProviders.reset()

    for (const locale of ['zh', 'en']) {
      await call(`${api}/tools/speech`, { cookie: listener.cookie, method: 'POST', body: { text: 'Read this.', locale } })
    }
    expect(sent()).toEqual([{ voice: 'mandarin-voice', speed: 1.1 }, { voice: 'custom-voice' }])

    const kept = await json(await saveMedia(staff.cookie, 'speech', { ...speech, voices: [mandarin] }))
    expect(kept.media.find((setting: { capability: string }) => setting.capability === 'speech').voices).toEqual([mandarin])
    expect((await auditEvents(staff.cookie)).find(event => event.action === 'ai.media_saved')?.detail).toMatchObject({ voices: [mandarin] })
    await json(await manage(staff.cookie, `/ai/media/speech?revision=${kept.revision}`, 'DELETE'))
    expect(await env.DB.prepare('SELECT * FROM ai_speech_voices').all()).toMatchObject({ results: [] })
  })

  it('refuses even an approved operation URL for Fish Audio and allows a custom pi-image endpoint', async () => {
    await restoreMedia()
    const { cookie } = await owner()
    const { id, configuration } = await addCredential(cookie, { endpoint: `${fishRoot}/tts`, apiKey: fishAudioKey })
    expect(await json(await saveMedia(cookie, 'speech', fish(id)), 400)).toEqual({ error: 'ai_endpoint_mismatch' })
    expect(await aiConfiguration(cookie)).toEqual(configuration)
    expect(fishAudioDouble.calls).toEqual([])
    const credentialId = await storeCredential(imageProviderKey, imageProviderEndpoint)
    const input = { provider: 'pi-image', credentialId, model: 'new-image' }
    const saved = await json(await saveMedia(cookie, 'image', input))
    expect(saved.media).toContainEqual({ ...input, capability: 'image', endpoint: imageProviderEndpoint, voice: null, voices: [] })
    expect(imageProvider.prompts).toEqual([])
    const unlisted = await storeCredential(imageProviderKey, 'https://unlisted.example/v1')
    expect(await json(await saveMedia(cookie, 'image', { ...input, credentialId: unlisted }), 400)).toEqual({ error: 'ai_endpoint_unavailable' })
  })

  it('verifies transcription with one generated Ogg Opus clip and the proposed model and key', async () => {
    await restoreMedia()
    const { cookie } = await signedIn('editor', { role: 'manager', management: ['ai.config.read', 'ai.config.write'] })
    const id = await storeCredential(fishAudioKey, fishRoot)
    const clips: File[] = []
    network.use(http.post(`${fishRoot}/asr`, async ({ request }) => {
      const form = await request.formData()
      clips.push(form.get('audio') as File)
      expect(form.get('language')).toBe(aiAudioProbe.language)
      expect(request.headers.get('model')).toBe(fish(id).model)
      expect(request.headers.get('authorization')).toBe(`Bearer ${fishAudioKey}`)
      return Response.json({ text: 'Hello world' })
    }))
    const saved = await json(await saveMedia(cookie, 'transcription', fish(id)))
    expect(saved.media).toContainEqual({ ...fish(id), capability: 'transcription', endpoint: fishRoot, voice: null, voices: [] })
    expect(clips).toHaveLength(1)
    expect(clips[0]!.type).toBe(speechClipFormat.type)
    const bytes = new Uint8Array(await clips[0]!.arrayBuffer())
    expect(speechClipDuration(bytes)).toBeGreaterThan(0)
    const header = new DataView(bytes.buffer, 27 + bytes[26]!)
    expect(header.getUint8(9)).toBe(1)
    expect(header.getUint32(12, true)).toBe(speechClipFormat.sampleRate)
  })

  it.each(['speech', 'transcription'])('refuses %s on a provider error without a write or audit', async capability => {
    const { cookie } = await owner()
    const id = await storeCredential(fishAudioKey, fishRoot)
    const before = await aiConfiguration(cookie)
    let status = 0
    let calls = 0
    network.use(http.post(`${fishRoot}/${capability === 'speech' ? 'tts' : 'asr'}`, () => {
      calls++
      return new Response(null, { status })
    }))
    for (const [failure, code, response] of [
      [401, 'ai_provider_auth', 502], [422, 'ai_provider_settings', 400], [503, 'ai_provider_failed', 502], [200, 'ai_provider_failed', 502],
    ] as const) {
      status = failure
      expect(await json(await saveMedia(cookie, capability, fish(id)), response)).toEqual({ error: code })
    }
    expect(calls).toBe(4)
    expect(await aiConfiguration(cookie)).toEqual(before)
    expect((await auditEvents(cookie)).filter(event => event.action === 'ai.media_saved')).toEqual([])
  })

  it('charges the editor once for a media test and respects a burst refusal before contacting the provider', async () => {
    await restoreMedia()
    const staff = await owner()
    const id = await storeCredential(fishAudioKey, fishRoot)
    const { revision } = await aiConfiguration(staff.cookie)
    const keys: string[] = []
    const save = (success: boolean) => app.fetch(new Request(`${origin}${api}/manager/ai/media/speech`, {
      method: 'PUT', headers: { Origin: origin, Cookie: staff.cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...fish(id), voice: null, voices: [], revision }),
    }), { ...env, LEARNING_AI_LIMIT: { limit: async ({ key }) => { keys.push(key); return { success } } } }, createExecutionContext())
    expect(await json(await save(false), 429)).toEqual({ error: 'rate_limited' })
    expect(fishAudioDouble.calls).toEqual([])
    await json(await save(true))
    expect(keys).toEqual([staff.id, staff.id])
    expect(fishAudioDouble.calls).toHaveLength(1)
    expect(fishAudioDouble.calls[0]).toMatchObject({ path: 'tts', body: aiAudioProbe })
  })

  it('keeps the working audio key if the replacement fails the linked audio probes', async () => {
    const { cookie } = await owner()
    const before = await aiConfiguration(cookie)
    const { credentialId } = before.media.find((row: { capability: string }) => row.capability === 'speech')
    expect(await json(await manage(cookie, `/ai/credentials/${credentialId}`, 'PUT', { revision: before.revision, apiKey: 'bad-key' }), 502))
      .toEqual({ error: 'ai_provider_auth' })
    expect(await aiConfiguration(cookie)).toEqual(before)
    expect(fishAudioDouble.calls.map(call => call.path).sort()).toEqual(['asr', 'tts'])
  })

  it('are offered only on an endpoint the deployment approves', async () => {
    await restoreMedia()
    const unlisted = await storeCredential(otherAudioKey, 'https://unlisted-audio.example/v1')
    await sql("UPDATE ai_media_settings SET provider = 'openai', credential_id = ? WHERE capability = 'transcription'", unlisted)
    expect(await capabilities()).toEqual(['speech', 'image'])
  })

  it('keep OpenAI speech and transcription of speech clips on guarded HTTP', async () => {
    const setting = { provider: 'openai', endpoint: openAiAudioEndpoint, model: 'speech-model', voice: 'custom-voice', voices: [], ...stored }
    const abortSignal = new AbortController().signal
    const spoken = await synthesizeSpeech(setting as never, { text: 'Read this.', language: 'en', abortSignal })
    expect(spoken).toEqual({ audio: new Uint8Array([1, 2, 3]), mediaType: 'audio/mpeg', times: null })
    expect(await transcribeAudio({ ...setting, model: 'transcription-model' } as never, { audio: new Uint8Array([1, 2]), locale: 'en-GB', abortSignal }))
      .toBe('OpenAI transcription')
    expect(audioProviders.calls[1]).toEqual({ path: 'openai transcription', key: `Bearer ${otherAudioKey}`, body: { model: 'transcription-model', language: 'en', fileType: 'audio/ogg' } })
  })

  it('wrap Google PCM as playable WAV and read the interactions transcript of a speech clip', async () => {
    const setting = { provider: 'google', endpoint: googleAudioEndpoint, model: 'speech-model', voice: 'Kore', voices: [], ...stored }
    const abortSignal = new AbortController().signal
    const spoken = await synthesizeSpeech(setting as never, { text: 'Read this.', language: 'en', abortSignal })
    expect(spoken.mediaType).toBe('audio/wav')
    expect(new DataView(spoken.audio.buffer).getUint32(24, true)).toBe(24_000)
    expect([...spoken.audio.slice(-4)]).toEqual([1, 0, 2, 0])
    expect(await transcribeAudio({ ...setting, model: 'transcription-model' } as never, { audio: new Uint8Array([1, 2]), locale: 'en-GB', abortSignal }))
      .toBe('Google transcription')
    expect(audioProviders.calls).toMatchObject([
      { path: 'google speech', key: otherAudioKey, body: { generationConfig: { responseModalities: ['AUDIO'] } } },
      { path: 'google transcription', key: otherAudioKey, body: {
        model: 'transcription-model', input: [{ type: 'audio', data: 'AQI=', mime_type: 'audio/ogg' }],
      } },
    ])
  })
})

/** A media setting's key, as a capability the site reads holds it. */
const stored = { credentialId: newId(), sealedKey: '', apiKey: async () => otherAudioKey }

describe('tutor images', () => {
  const drawRequest = { question: 'Draw a series circuit' }
  const asksToDraw = (request: { messages: { content: unknown }[] }) => JSON.stringify(request.messages[1]?.content).includes(drawRequest.question)

  it('lets the tutor attach generated images only for learners with images.generate', async () => {
    await keepSiteDefault()
    await useModelProvider((await owner()).cookie)
    scriptTool(asksToDraw, 'generate_image', { prompt: 'A labeled series circuit with one battery and two lamps' },
      result => ({ content: result.attached ? 'The diagram shows the single current path.' : 'No image.' }))

    const reader = await signedIn('bob', { permissions: searching })
    const plain = await askSearchTutor(reader.cookie, drawRequest)
    expect(plain.images).toBeUndefined()
    expect(modelProvider.calls.at(-1)!.body!.tools!.map(tool => tool.function.name)).not.toContain('generate_image')

    const illustrator = await signedIn('alice', { permissions: [...searching, 'images.generate'] })
    const reply = await askSearchTutor(illustrator.cookie, drawRequest)
    expect(reply.explanation).toBe('The diagram shows the single current path.')
    expect(reply.images).toEqual([{ src: generatedImage, alt: 'A labeled series circuit with one battery and two lamps' }])
    expect(imageProvider.prompts).toEqual(['A labeled series circuit with one battery and two lamps'])
  })
})

describe('trace retention', () => {
  const setRetention = (cookie: string, body: object) => manage(cookie, '/data/retention', 'PUT', body)
  const retention = async (cookie: string) => json(await manage(cookie, '/data/retention'))
  /** Puts the site's retention back to the seeded default once the current test finishes, for tests that change it. */
  const restoreRetention = (cookie: string) => onTestFinished(async () => {
    const { revision } = await retention(cookie)
    await json(await setRetention(cookie, { days: aiTraceRetentionLimits.defaultDays, revision }))
  })

  it('lets owners set the retention, guarded by revision and audited', async () => {
    const staff = await owner()
    const { revision } = await retention(staff.cookie)
    expect(await retention(staff.cookie)).toEqual({ days: 30, revision })
    restoreRetention(staff.cookie)
    // Retention is site data policy, not AI configuration: AI editors and auditors cannot read or change it.
    const manager = await signedIn('manager', { role: 'manager', management: ['ai.config.read', 'ai.config.write', 'audit.view'] })
    expect((await manage(manager.cookie, '/data/retention')).status).toBe(403)
    expect((await setRetention(manager.cookie, { days: 7, revision })).status).toBe(403)
    expect((await setRetention(staff.cookie, { days: 0, revision })).status).toBe(400)
    expect((await setRetention(staff.cookie, { days: 366, revision })).status).toBe(400)

    expect(await json(await setRetention(staff.cookie, { days: 7, revision }))).toEqual({ days: 7, revision: revision + 1 })
    expect((await setRetention(staff.cookie, { days: 14, revision })).status).toBe(409)
    expect(await retention(staff.cookie)).toEqual({ days: 7, revision: revision + 1 })
    expect((await json(await call(`${api}/auth/session`))).site.ai.traceRetentionDays).toBe(7)
    const audit = (await auditEvents(staff.cookie)).filter(event => event.action === 'ai.trace_retention_updated')
    expect(audit.map(event => event.detail)).toEqual([{ days: 7 }])
  })
})
