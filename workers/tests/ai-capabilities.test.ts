import { configuredMedia, synthesizeSpeech, transcribeAudio } from '../src/ai/capabilities'
import { audioCalls, googleAudioEndpoint, openAiAudioEndpoint, otherAudioKey } from './helpers/audio-providers'
import { env } from 'cloudflare:workers'
import { beforeEach, describe, expect, it, onTestFinished } from 'vitest'
import { aiTraceRetentionLimits, practiceTutorConversationDays, dayMs } from '@testready/shared'
import { removeExpiredTutorRuns } from '../src/tutor/run'
import { seedModelProfile, useModelProvider } from './helpers/ai'
import { account, api, call, json, manage } from './helpers/api'
import { fishAudioDouble, spokenAudio } from './helpers/fish-audio'
import { auditEvents, command, mixedQuestions, owner, publishedPractice, reachShortAnswer, signedIn, sql, startAttempt } from './helpers/fixtures'
import { generatedImage, imageProvider } from './helpers/image-provider'
import { acceptedShortAnswer, modelProvider } from './helpers/model-provider'
import { askSearchTutor, explainPractice, scriptTool, searchQuestion } from './helpers/tutor'

const searching = ['search.view', 'search.explain']
const setPreference = (cookie: string, body: object) => call(`${api}/account/preferences`, { cookie, method: 'PUT', body })
const savedContent = async (userId: string) =>
  (await env.DB.prepare('SELECT content FROM tutor_runs WHERE user_id = ? ORDER BY started_at').bind(userId).all<{ content: string | null }>()).results
    .map(row => row.content && JSON.parse(row.content))

beforeEach(() => seedModelProfile())

describe('account AI settings', () => {
  it('reports configured capabilities, the retention period and the conversation preference', async () => {
    const learner = await signedIn('alice')
    expect(await account(learner.cookie)).toMatchObject({
      aiCapabilities: ['speech', 'transcription', 'image'], aiTraceRetentionDays: 30, preferences: { saveAiConversations: true },
    })
  })

  it('saves tutor conversations until the learner turns saving off, then deletes them', async () => {
    const learner = await signedIn('alice', { permissions: searching })
    await askSearchTutor(learner.cookie)
    const [saved] = await savedContent(learner.id)
    expect(saved.prompt).toContain(searchQuestion.query)
    expect(saved.instructions).toMatch(/^You tutor one learner in English/)
    expect(saved.reply).toBe(saved.steps.at(-1).text.trim())

    expect((await setPreference(learner.cookie, { saveAiConversations: 'no' })).status).toBe(400)
    expect((await setPreference(learner.cookie, { saveAiConversations: false, extra: true })).status).toBe(400)
    expect((await setPreference(learner.cookie, { saveAiConversations: false })).status).toBe(204)
    expect((await account(learner.cookie)).preferences.saveAiConversations).toBe(false)
    await askSearchTutor(learner.cookie)
    expect(await savedContent(learner.id)).toEqual([null, null])

    // Run metadata is kept regardless of the preference.
    const traces = await env.DB.prepare('SELECT trace FROM tutor_runs WHERE user_id = ?').bind(learner.id).all<{ trace: string }>()
    expect(traces.results.map(row => JSON.parse(row.trace).modelRounds.length)).toEqual([1, 1])

    expect((await setPreference(learner.cookie, { saveAiConversations: true })).status).toBe(204)
    await askSearchTutor(learner.cookie)
    expect((await savedContent(learner.id)).at(-1).prompt).toContain(searchQuestion.query)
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
      path: 'tts', model: 's2.1-pro', key: `Bearer ${env.FISH_API_KEY}`,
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

describe('deployment AI configuration errors', () => {
  it('fail every request that reads them instead of turning a feature off', async () => {
    const { HostedAiConfiguration } = await import('../src/ai/settings')
    const media = (AI_CAPABILITIES: string) => () => configuredMedia({ ...env, AI_CAPABILITIES } as typeof env)
    expect(media('{')).toThrow('AI_CAPABILITIES is not JSON')
    expect(media(JSON.stringify({ speech: { provider: 'unknown', model: 'm', apiKeySecret: 'FISH_API_KEY' } }))).toThrow('AI_CAPABILITIES is invalid at speech / provider')
    expect(media(JSON.stringify({ speech: { provider: 'fish-audio', model: 'm', apiKeySecret: 'MISSING_KEY' } }))).toThrow('MISSING_KEY')
    const configuration = (overrides: Partial<typeof env>) => HostedAiConfiguration.manage({ ...env, ...overrides } as typeof env)
    await expect(configuration({ AI_PROVIDER_KEYS: 'not json' })).rejects.toThrow('AI_PROVIDER_KEYS is not JSON')
    await expect(configuration({ AI_PROVIDER_KEYS: JSON.stringify({ 'https://model-provider.example/v1': { Primary: 5 } }) }))
      .rejects.toThrow('AI_PROVIDER_KEYS is invalid')
    await expect(configuration({ CONFIG_ENCRYPTION_KEY: 'short' })).rejects.toThrow('CONFIG_ENCRYPTION_KEY')
    await expect(configuration({ AI_ALLOWED_ENDPOINTS: 'http://insecure.example' })).rejects.toThrow('AI_ALLOWED_ENDPOINTS')
  })
})

describe('deployment audio providers', () => {
  it('keeps OpenAI speech and transcription on guarded HTTP', async () => {
    const setting = { provider: 'openai', baseURL: openAiAudioEndpoint, model: 'speech-model', apiKeySecret: 'AUDIO_KEY' }
    const media = configuredMedia({ ...env, AUDIO_KEY: otherAudioKey, AI_CAPABILITIES: JSON.stringify({
      speech: { ...setting, voice: 'custom-voice' }, transcription: { ...setting, model: 'transcription-model' },
    }) } as typeof env)
    const abortSignal = new AbortController().signal
    const spoken = await synthesizeSpeech(media.speech!, { text: 'Read this.', language: 'en', abortSignal })
    expect(spoken).toEqual({ audio: new Uint8Array([1, 2, 3]), mediaType: 'audio/mpeg' })
    expect(await transcribeAudio(media.transcription!, { audio: new Uint8Array([1, 2]), language: 'en', abortSignal }))
      .toBe('OpenAI transcription')
    expect(audioCalls).toEqual([
      { path: 'openai speech', key: `Bearer ${otherAudioKey}`, body: {
        model: 'speech-model', input: 'Read this.', voice: 'custom-voice', response_format: 'mp3',
      } },
      { path: 'openai transcription', key: `Bearer ${otherAudioKey}`, body: { model: 'transcription-model', language: 'en', fileType: 'audio/wav' } },
    ])
  })

  it('wraps Google PCM as playable WAV and reads the interactions transcript', async () => {
    const setting = { provider: 'google', baseURL: googleAudioEndpoint, model: 'speech-model', apiKeySecret: 'AUDIO_KEY' }
    const media = configuredMedia({ ...env, AUDIO_KEY: otherAudioKey, AI_CAPABILITIES: JSON.stringify({
      speech: setting, transcription: { ...setting, model: 'transcription-model' },
    }) } as typeof env)
    const abortSignal = new AbortController().signal
    const spoken = await synthesizeSpeech(media.speech!, { text: 'Read this.', language: 'en', abortSignal })
    expect(spoken.mediaType).toBe('audio/wav')
    expect(new DataView(spoken.audio.buffer).getUint32(24, true)).toBe(24_000)
    expect([...spoken.audio.slice(-4)]).toEqual([1, 0, 2, 0])
    expect(await transcribeAudio(media.transcription!, { audio: new Uint8Array([1, 2]), language: 'en', abortSignal }))
      .toBe('Google transcription')
    expect(audioCalls).toMatchObject([
      { path: 'google speech', key: otherAudioKey, body: { generationConfig: { responseModalities: ['AUDIO'] } } },
      { path: 'google transcription', key: otherAudioKey, body: {
        model: 'transcription-model', input: [{ type: 'audio', data: 'AQI=', mime_type: 'audio/wav' }],
      } },
    ])
  })
})

describe('tutor images', () => {
  const drawRequest = { query: 'Draw a series circuit', locale: 'en' }
  const asksToDraw = (request: { messages: { content: unknown }[] }) => JSON.stringify(request.messages[1]?.content).includes(drawRequest.query)

  it('lets the tutor attach generated images only for learners with images.generate', async () => {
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
    expect((await account((await signedIn('alice')).cookie)).aiTraceRetentionDays).toBe(7)
    const audit = (await auditEvents(staff.cookie)).filter(event => event.action === 'ai.trace_retention_updated')
    expect(audit.map(event => event.detail)).toEqual([{ days: 7 }])
  })

  it('removes runs past the current retention when the cleanup runs', async () => {
    const staff = await owner()
    const learner = await signedIn('alice', { permissions: searching })
    await askSearchTutor(learner.cookie)
    await askSearchTutor(learner.cookie)
    const runs = () => env.DB.prepare('SELECT id FROM tutor_runs WHERE user_id = ? ORDER BY started_at, id').bind(learner.id).all<{ id: string }>()
    const [older, newer] = (await runs()).results
    await sql('UPDATE tutor_runs SET started_at = started_at - ? WHERE id = ?', 10 * dayMs, older!.id)
    await sql('UPDATE tutor_turns SET expires_at = expires_at - ? WHERE id = ?', 10 * dayMs, older!.id)

    await removeExpiredTutorRuns(env.DB)
    expect((await runs()).results).toHaveLength(2)
    restoreRetention(staff.cookie)
    await json(await setRetention(staff.cookie, { days: 7, revision: (await retention(staff.cookie)).revision }))
    await removeExpiredTutorRuns(env.DB)
    expect((await runs()).results).toEqual([{ id: newer!.id }])
  })

  it('keeps a Practice Tutor run while its conversation can resume, but removes its saved content', async () => {
    const staff = await owner()
    const practice = await publishedPractice(staff.cookie, await mixedQuestions(staff.cookie))
    await useModelProvider(staff.cookie)
    const learner = await signedIn('alice', { permissions: ['practice.view', 'practice.submit', 'practice.explain'] })
    const { path } = await startAttempt(learner.cookie, { slug: practice.resource, version: 1 })
    const revision = await reachShortAnswer(learner.cookie, path, practice.questions)
    const question = practice.questions[4]!.id
    await json(await command(learner.cookie, path, revision, { type: 'answer', questionId: question, option: acceptedShortAnswer }))
    expect((await explainPractice(learner.cookie, path, question)).status).toBe(200)
    restoreRetention(staff.cookie)
    await json(await setRetention(staff.cookie, { days: 1, revision: (await retention(staff.cookie)).revision }))
    await sql("UPDATE tutor_runs SET started_at = started_at - ? WHERE kind = 'practice' AND user_id = ?", 2 * dayMs, learner.id)

    await removeExpiredTutorRuns(env.DB)
    const practiceRuns = () => env.DB.prepare("SELECT content FROM tutor_runs WHERE kind = 'practice' AND user_id = ?").bind(learner.id).all<{ content: string | null }>()
    expect((await practiceRuns()).results).toEqual([{ content: null }])

    await removeExpiredTutorRuns(env.DB, Date.now() + (practiceTutorConversationDays + 1) * dayMs)
    expect((await practiceRuns()).results).toEqual([])
  })
})
