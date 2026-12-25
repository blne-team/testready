import { beforeAll, describe, expect, it } from 'vitest'
import { aiUsageEstimate, tutorLimits } from '@testready/shared'
import { env } from 'cloudflare:workers'
import { keepSiteDefault, seedModelProfile, useModelProvider } from './helpers/ai'
import { api, call, json, manage } from './helpers/api'
import { fishAudioDouble, fishAudioKey, spokenAudio } from './helpers/fish-audio'
import { owner, signedIn, searching } from './helpers/fixtures'
import { generatedImage, imageProvider } from './helpers/image-provider'
import { modelProvider } from './helpers/model-provider'
import { askSearchTutor, explainSearch, scriptTool, searchQuestion } from './helpers/tutor'

beforeAll(() => seedModelProfile())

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

describe('daily AI budget', () => {
  it('charges a bounded estimate when a completed tutor call omits provider usage', async () => {
    const staff = await owner()
    const learner = await signedIn('alice', { permissions: searching })
    const { configuration } = await useModelProvider(staff.cookie)
    const dailyTokens = 1000
    await json(await manage(staff.cookie, '/ai/usage', 'PUT', { dailyTokens, revision: configuration.revision }))
    const answer = 'A series circuit has one path. '.repeat(tutorLimits.replyTokens).trim()
    modelProvider.script(() => ({ content: answer, omitUsage: true }))
    await json(await explainSearch(learner.cookie))
    const attempt = await env.DB.prepare(`SELECT json_extract(trace, '$.modelRounds[0].inputTokens') AS inputTokens,
        json_extract(trace, '$.modelRounds[0].outputTokens') AS outputTokens
      FROM tutor_runs WHERE user_id = ?`).bind(learner.id).first<{ inputTokens: number; outputTokens: number }>()
    expect(attempt!.inputTokens).toBeGreaterThan(Math.ceil(searchQuestion.question.length / aiUsageEstimate.charsPerToken))
    expect(attempt!.inputTokens).toBeLessThanOrEqual(aiUsageEstimate.maxInputTokens)
    expect(attempt!.outputTokens).toBe(dailyTokens)
    expect(await env.DB.prepare('SELECT tokens FROM ai_daily_usage WHERE user_id = ?').bind(learner.id).first('tokens'))
      .toBe(attempt!.inputTokens + attempt!.outputTokens)
    const calls = modelProvider.calls.length
    expect(await json(await explainSearch(learner.cookie), 429)).toEqual({ error: 'ai_daily_limit' })
    expect(modelProvider.calls).toHaveLength(calls)
  })
})
