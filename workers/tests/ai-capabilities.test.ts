import { http } from 'msw'
import { createExecutionContext } from 'cloudflare:test'
import { env } from 'cloudflare:workers'
import { beforeEach, describe, expect, it } from 'vitest'
import { aiAudioProbe, hostedAiProviders, newId, speechClipDuration, speechClipFormat, type AiCapability } from '@testready/shared'
import { synthesizeSpeech, transcribeAudio } from '../src/ai/media/capabilities'
import { AiConfigurationRepository } from '../src/ai/settings'
import app from '../src/app'
import { json, origin } from './helpers/api'
import { audioProviders, googleAudioEndpoint, openAiAudioEndpoint, otherAudioKey } from './helpers/audio-providers'
import { offerMedia } from './helpers/authoring'
import { fishAudioDouble, fishAudioKey } from './helpers/fish-audio'
import { count, sql } from './helpers/fixtures'
import { imageProvider, imageProviderEndpoint, imageProviderKey } from './helpers/image-provider'
import { network } from './helpers/network'
import { aiOf, storeCredential } from './helpers/organization-ai'
import { organization, sessionDigestOf, type TestOrganization } from './helpers/organizations'

beforeEach(() => {
  audioProviders.reset()
  network.use(...audioProviders.handlers())
})

type Ai = ReturnType<typeof aiOf>
const saveMedia = (ai: Ai, capability: string, body: object) => ai.send(`/media/${capability}`, 'PUT', { voice: null, voices: [], ...body })
const settingOf = async (ai: Ai, capability: AiCapability) => (await ai.read()).media.find(setting => setting.capability === capability)
/** The media the organization's members are offered. */
const offered = async (org: TestOrganization) => (await json(await org.call(org.owner, '/session'))).media
const fishRoot = hostedAiProviders['fish-audio'].baseURL
const fish = (credentialId: string) => ({ provider: 'fish-audio', credentialId, model: 'test-audio' })

describe('a deployment\'s settings', () => {
  it('fail every request that reads them when they are malformed, instead of turning a feature off', async () => {
    const org = await organization()
    const session = await sessionDigestOf(org.owner)
    const read = (overrides: Partial<typeof env>) => AiConfigurationRepository.read({ ...env, ...overrides } as typeof env, { db: env.DB, organization: org.id, session })
    await expect(read({ CONFIG_ENCRYPTION_KEY: 'short' })).rejects.toThrow('CONFIG_ENCRYPTION_KEY')
    await expect(read({ AI_ALLOWED_ENDPOINTS: 'http://insecure.example' })).rejects.toThrow('AI_ALLOWED_ENDPOINTS')
  })
})

describe('media', () => {
  it('are each set up on a stored key, which stays while one uses it, and are offered from then on', async () => {
    const [org, other] = [await organization(), await organization()]
    const ai = aiOf(org)
    const credentialId = await ai.key({ endpoint: openAiAudioEndpoint, apiKey: otherAudioKey })
    const speech = { provider: 'openai', credentialId, model: 'speech-model', voice: 'custom-voice' }
    for (const [capability, body] of [['speech', { ...speech, provider: 'pi-image' }], ['speech', { ...speech, credentialId: newId() }], ['video', speech]] as const) expect((await saveMedia(ai, capability, body)).status).toBe(400)
    const saved = await json(await saveMedia(ai, 'speech', speech))
    expect(saved.media).toEqual([{ capability: 'speech', provider: 'openai', credentialId, endpoint: openAiAudioEndpoint, model: 'speech-model', voice: 'custom-voice', voices: [] }])
    // It was tried with a sentence of its own before it was saved.
    expect(audioProviders.calls).toEqual([{ path: 'openai speech', key: `Bearer ${otherAudioKey}`, body: { model: speech.model, input: aiAudioProbe.text, voice: speech.voice, response_format: 'mp3' } }])
    expect([await offered(org), await offered(other)]).toEqual([['speech'], []])
    expect(await json(await ai.send(`/credentials/${credentialId}`, 'DELETE'), 409)).toEqual({ error: 'ai_credential_in_use' })
    // Without a voice, speech starts from its provider's.
    await json(await saveMedia(ai, 'speech', { ...speech, voice: null }))
    expect((await settingOf(ai, 'speech'))!.voice).toBe('alloy')

    await json(await ai.send('/media/speech', 'DELETE'))
    expect(await offered(org)).toEqual([])
    expect((await ai.send('/media/speech', 'DELETE')).status).toBe(404)
    await json(await ai.send(`/credentials/${credentialId}`, 'DELETE'))
    expect((await org.audited()).filter(entry => entry.action.startsWith('ai.media_')).map(entry => [entry.action, entry.target])).toEqual([['ai.media_saved', 'speech'], ['ai.media_saved', 'speech'], ['ai.media_removed', 'speech']])
  })

  it('say each language in the voice and at the pace set for it, tried before it is saved, and drop the voices with speech', async () => {
    const [org, other] = [await organization(), await organization()]
    const ai = aiOf(org)
    const credentialId = await storeCredential(org, otherAudioKey, openAiAudioEndpoint)
    const speech = { provider: 'openai', credentialId, model: 'speech-model', voice: 'custom-voice' }
    const mandarin = { language: 'zh', voice: 'mandarin-voice', speed: 1.1 }
    for (const voices of [[mandarin, { ...mandarin, voice: 'other' }], [{ ...mandarin, language: 'xx' }], [{ ...mandarin, voice: ' ' }],
      [{ ...mandarin, speed: 2.5 }], [{ ...mandarin, speed: 1.13 }], [{ language: 'zh', voice: 'mandarin-voice' }]]) {
      expect((await saveMedia(ai, 'speech', { ...speech, voices })).status).toBe(400)
    }
    expect((await saveMedia(ai, 'transcription', { ...fish(credentialId), voices: [mandarin] })).status).toBe(400)
    // A provider that takes no pace speaks every language at its own.
    const google = await storeCredential(org, otherAudioKey, googleAudioEndpoint)
    expect((await saveMedia(ai, 'speech', { provider: 'google', credentialId: google, model: 'speech-model', voices: [mandarin] })).status).toBe(400)
    expect(audioProviders.calls).toEqual([])

    const french = { language: 'fr', voice: 'custom-voice', speed: 1 }
    await json(await saveMedia(ai, 'speech', { ...speech, voices: [mandarin, french] }))
    expect((await settingOf(ai, 'speech'))!.voices).toEqual([french, mandarin])
    // The default voice and each language's are tried, at their pace; a voice's own pace is not sent.
    const sent = audioProviders.calls.map(call => { const { voice, speed } = call.body as { voice: string; speed?: number }; return { voice, speed } })
    expect(sent).toEqual([{ voice: 'custom-voice' }, { voice: 'custom-voice' }, { voice: 'mandarin-voice', speed: 1.1 }])

    // Another organization's voices stay, and a save made too late replaces none.
    await sql("INSERT INTO ai_speech_voices (organization_id, language, voice, speed) VALUES (?, 'zh', 'theirs', 1)", other.id)
    const { revision } = await ai.read()
    await json(await saveMedia(ai, 'speech', { ...speech, voices: [mandarin] }))
    expect((await ai.send('/media/speech', 'PUT', { ...speech, voices: [] }, revision)).status).toBe(409)
    expect((await settingOf(ai, 'speech'))!.voices).toEqual([mandarin])
    await json(await ai.send('/media/speech', 'DELETE'))
    expect(await count('SELECT COUNT(*) AS count FROM ai_speech_voices WHERE organization_id = ?', org.id)).toBe(0)
    expect(await count('SELECT COUNT(*) AS count FROM ai_speech_voices WHERE organization_id = ?', other.id)).toBe(1)
  })

  it('refuse an address that is not Fish Audio\'s own, and take any approved one for images, without making one', async () => {
    const org = await organization()
    const ai = aiOf(org)
    expect(await json(await saveMedia(ai, 'speech', fish(await storeCredential(org, fishAudioKey, `${fishRoot}/tts`))), 400)).toEqual({ error: 'ai_endpoint_mismatch' })
    expect(fishAudioDouble.calls).toEqual([])
    const input = { provider: 'pi-image', credentialId: await storeCredential(org, imageProviderKey, imageProviderEndpoint), model: 'new-image' }
    await json(await saveMedia(ai, 'image', input))
    expect(await settingOf(ai, 'image')).toEqual({ ...input, capability: 'image', endpoint: imageProviderEndpoint, voice: null, voices: [] })
    expect(imageProvider.prompts).toEqual([])
    const unlisted = await storeCredential(org, imageProviderKey, 'https://unlisted.example/v1')
    expect(await json(await saveMedia(ai, 'image', { ...input, credentialId: unlisted }), 400)).toEqual({ error: 'ai_endpoint_unavailable' })
  })

  it('try transcription with one generated Ogg Opus clip and the proposed model and key', async () => {
    const org = await organization()
    const ai = aiOf(org, await org.member('manager', 'ai-manager'))
    const credential = await storeCredential(org, fishAudioKey, fishRoot)
    const clips: File[] = []
    network.use(http.post(`${fishRoot}/asr`, async ({ request }) => {
      const form = await request.formData()
      clips.push(form.get('audio') as File)
      expect(form.get('language')).toBe(aiAudioProbe.language)
      expect(request.headers.get('model')).toBe(fish(credential).model)
      expect(request.headers.get('authorization')).toBe(`Bearer ${fishAudioKey}`)
      return Response.json({ text: 'Hello world' })
    }))
    const saved = await json(await saveMedia(ai, 'transcription', fish(credential)))
    expect(saved.media).toContainEqual({ ...fish(credential), capability: 'transcription', endpoint: fishRoot, voice: null, voices: [] })
    expect(clips).toHaveLength(1)
    expect(clips[0]!.type).toBe(speechClipFormat.type)
    const bytes = new Uint8Array(await clips[0]!.arrayBuffer())
    expect(speechClipDuration(bytes)).toBeGreaterThan(0)
    const header = new DataView(bytes.buffer, 27 + bytes[26]!)
    expect(header.getUint8(9)).toBe(1)
    expect(header.getUint32(12, true)).toBe(speechClipFormat.sampleRate)
  })

  it.each(['speech', 'transcription'] as const)('save no %s on a provider error, and say which', async capability => {
    const org = await organization()
    const ai = aiOf(org)
    const credential = await storeCredential(org, fishAudioKey, fishRoot)
    const before = await ai.read()
    let status = 0
    network.use(http.post(`${fishRoot}/${capability === 'speech' ? 'tts' : 'asr'}`, () => new Response(null, { status })))
    for (const [failure, code, response] of [
      [401, 'ai_provider_auth', 502], [422, 'ai_provider_settings', 400], [503, 'ai_provider_failed', 502], [200, 'ai_provider_failed', 502],
    ] as const) {
      status = failure
      expect(await json(await saveMedia(ai, capability, fish(credential)), response)).toEqual({ error: code })
    }
    expect(await ai.read()).toEqual(before)
    expect((await org.audited()).filter(entry => entry.action === 'ai.media_saved')).toEqual([])
  })

  it('count a test once against the burst limit of whoever makes it, before the provider is contacted', async () => {
    const org = await organization()
    const ai = aiOf(org)
    const credential = await storeCredential(org, fishAudioKey, fishRoot)
    const { revision } = await ai.read()
    const keys: string[] = []
    const save = (success: boolean) => app.fetch(new Request(`${origin}${org.path('/ai/media/speech')}`, {
      method: 'PUT', headers: { Origin: origin, Cookie: org.owner.cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...fish(credential), voice: null, voices: [], revision }),
    }), { ...env, LEARNING_AI_LIMIT: { limit: async ({ key }) => { keys.push(key); return { success } } } }, createExecutionContext())
    expect(await json(await save(false), 429)).toEqual({ error: 'rate_limited' })
    expect(fishAudioDouble.calls).toEqual([])
    await json(await save(true))
    expect(keys).toEqual([org.owner.id, org.owner.id])
    expect(fishAudioDouble.calls).toMatchObject([{ path: 'tts', body: aiAudioProbe }])
  })

  it('keep their key when speech or transcription refuses the new one', async () => {
    const org = await organization()
    await offerMedia(org)
    const ai = aiOf(org)
    const before = await ai.read()
    const { credentialId } = (await settingOf(ai, 'speech'))!
    expect(await json(await ai.send(`/credentials/${credentialId}`, 'PUT', { apiKey: 'bad-key' }), 502)).toEqual({ error: 'ai_provider_auth' })
    expect(await ai.read()).toEqual(before)
    expect(fishAudioDouble.calls.map(call => call.path).sort()).toEqual(['asr', 'tts'])
  })

  it('are offered only at an address the deployment approves', async () => {
    const org = await organization()
    await offerMedia(org)
    const unlisted = await storeCredential(org, otherAudioKey, 'https://unlisted-audio.example/v1')
    await sql("UPDATE ai_media_settings SET provider = 'openai', credential_id = ? WHERE organization_id = ? AND capability = 'transcription'", unlisted, org.id)
    expect(await offered(org)).toEqual(['speech', 'image'])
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

/** A media setting's key, as a request opens it. */
const stored = { credentialId: newId(), sealedKey: '', apiKey: async () => otherAudioKey }
