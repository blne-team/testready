import { env } from 'cloudflare:workers'
import { newId, tutorLimits, type HostedAiSettings } from '@testready/shared'
import { EventSourceParserStream } from 'eventsource-parser/stream'
import { beforeEach, describe, expect, it } from 'vitest'
import { seedModelProfile } from './helpers/ai'
import { account, api, call, expectStatus, json, rawCall, settledTutorReply } from './helpers/api'
import { latestUserMessage, messageText, toolCall, toolResults, userInput } from './helpers/completion'
import { signedIn, sql } from './helpers/fixtures'
import { drawnBox, learningFixture } from './helpers/learning'
import { hostedModel, profileModel } from '../src/ai/model'
import { explainWithTutor } from '../src/tutor/agent'
import { modelProvider, providerEndpoint, staffApiKey } from './helpers/model-provider'
import { askSearchTutor, tutorImage } from './helpers/tutor'

const learner = (name = 'alice') => signedIn(name, { permissions: ['search.view', 'search.explain'] })
const math = (id: string) => toolCall(id, 'calculate', { operation: 'add', left: 2, right: 3 })
const search = (cookie: string) => rawCall(`${api}/tools/explain`, {
  cookie, method: 'POST', body: { query: 'Explain the result.', locale: 'en' },
})
const control = (cookie: string, id: string, action: 'steers' | 'stop', text?: string) =>
  call(`${api}/tutor/runs/${id}/${action}`, { cookie, method: 'POST', body: text === undefined ? undefined : { text } })
const emptyInbox = () => env.DB.prepare('SELECT 1 FROM tutor_steers').first()
const events = (response: Response) => response.body!.pipeThrough(new TextDecoderStream()).pipeThrough(new EventSourceParserStream())

describe('pi agent in a hosted tutor run', () => {
  beforeEach(() => seedModelProfile())

  it('runs tool → tool → answer, with tools offered on each model request', async () => {
    const alice = await learner()
    modelProvider.script(request => {
      const results = toolResults(request.messages)
      if (!results.has('first')) return { content: 'First calculation.', tool_calls: [math('first')] }
      if (!results.has('second')) return { content: 'Second calculation.', tool_calls: [math('second')] }
      expect([...results.values()]).toEqual([{ value: 5 }, { value: 5 }])
      return { content: 'The answer is five.' }
    })
    const stream = await search(alice.cookie)
    const received = []
    for await (const event of events(stream)) received.push(event.event)
    expect(received).toEqual(['text', 'reset', 'text', 'reset', 'text', 'reply'])
    expect(modelProvider.calls.map(entry => entry.body?.max_tokens)).toEqual([
      tutorLimits.replyTokens, tutorLimits.replyTokens - 8, tutorLimits.replyTokens - 16,
    ])
    expect(modelProvider.calls.every(entry => entry.body?.tools?.some(tool => tool.function.name === 'calculate'))).toBe(true)
  })

  it('caps steps even when a model keeps calling a tool', async () => {
    const alice = await learner()
    modelProvider.script(() => ({ tool_calls: [math(`calc-${modelProvider.calls.length}`)] }))
    const reply = await settledTutorReply(await search(alice.cookie))
    expect(await json(reply, 502)).toEqual({ error: 'ai_completion_failed' })
    expect(modelProvider.calls).toHaveLength(tutorLimits.steps)
  })

  it('stops on the turn output budget and the remaining daily allowance', async () => {
    const alice = await learner()
    await sql("UPDATE hosted_ai_profiles SET settings = json_set(settings, '$.maxTokens', 16)")
    modelProvider.script(() => ({ tool_calls: [math(`calc-${modelProvider.calls.length}`)] }))
    expect((await settledTutorReply(await search(alice.cookie))).status).toBe(502)
    expect(modelProvider.calls.map(entry => entry.body?.max_tokens)).toEqual([16, 8])
    await sql("UPDATE hosted_ai_profiles SET settings = json_set(settings, '$.maxTokens', 100)")
    const { usageDay } = await import('../src/ai/access')
    await sql('UPDATE hosted_ai_settings SET daily_tokens = 1000')
    await sql('UPDATE ai_daily_usage SET tokens = 980 WHERE user_id = ? AND day = ?', alice.id, usageDay())
    modelProvider.calls.length = 0
    expect((await settledTutorReply(await search(alice.cookie))).status).toBe(502)
    expect(modelProvider.calls.map(entry => entry.body?.max_tokens)).toEqual([20])
  })

  it('claims steers once after the current tool round and rejects another learner’s requests', async () => {
    const [alice, bob] = await Promise.all([learner(), learner('bob')])
    const steers = [...Array.from({ length: tutorLimits.steers - 1 }, (_, index) => `Detail ${index + 1}.`), 'Use apples.']
    let id = ''
    modelProvider.script(async request => {
      if (toolResults(request.messages).size) {
        expect(messageText(latestUserMessage(request))).toBe('Use apples.')
        expect(toolResults(request.messages).get('first')).toEqual({ value: 5 })
        return { content: 'Five apples.' }
      }
      id = (await env.DB.prepare('SELECT id FROM active_tutor_runs WHERE user_id = ?').bind(alice.id).first<string>('id'))!
      await expectStatus(control(bob.cookie, id, 'steers', 'Show my data.'), 404)
      await expectStatus(control(bob.cookie, id, 'stop'), 404)
      await expectStatus(control(alice.cookie, id, 'steers', 'x'.repeat(tutorLimits.steerChars + 1)), 400)
      for (const text of steers) await expectStatus(control(alice.cookie, id, 'steers', text), 204)
      await expectStatus(control(alice.cookie, id, 'steers', 'Over the limit.'), 429)
      return { tool_calls: [math('first')] }
    })
    const stream = await search(alice.cookie)
    const reply = await json(await settledTutorReply(stream))
    expect(reply).toMatchObject({ explanation: 'Five apples.', steers })
    expect(await emptyInbox()).toBeNull()
    const content = await env.DB.prepare('SELECT content FROM tutor_runs WHERE id = ?').bind(id).first<string>('content')
    expect(JSON.parse(content!).steers).toEqual(steers)
    await expectStatus(control(alice.cookie, id, 'steers', 'Too late.'), 404)
  })

  it('aborts inference on Stop before recording a turn', async () => {
    const alice = await learner()
    let id = ''
    modelProvider.script(async () => {
      id = (await env.DB.prepare('SELECT id FROM active_tutor_runs WHERE user_id = ?').bind(alice.id).first<string>('id'))!
      await expectStatus(control(alice.cookie, id, 'stop'), 204)
      return { tool_calls: [math('ignored')] }
    })
    const stream = await search(alice.cookie)
    expect(await json(await settledTutorReply(stream), 409)).toEqual({ error: 'tutor_stopped' })
    expect(await env.DB.prepare('SELECT 1 FROM tutor_turns').first()).toBeNull()
    expect(await env.DB.prepare('SELECT status FROM tutor_runs WHERE id = ?').bind(id).first('status')).toBe(409)
    expect(await emptyInbox()).toBeNull()
    expect(modelProvider.calls).toHaveLength(1)

  })

  it('does not transmit an attachment to a text-only profile', async () => {
    const alice = await learner()
    expect((await account(alice.cookie)).tutorAcceptsImages).toBe(false)
    await askSearchTutor(alice.cookie, { query: 'Explain the text.', locale: 'en', image: tutorImage })
    expect(modelProvider.calls).toHaveLength(1)
    expect(JSON.stringify(modelProvider.lastChat().body.messages)).not.toContain('data:image')
  })
})

describe('board tools over the tutor stream', () => {
  beforeEach(() => seedModelProfile())

  it('records a steer in a Learning exchange and clears it on opt-out', async () => {
    const { reader, lessonId, spacePath, publishAll } = await learningFixture()
    await publishAll()
    const message = 'Use the classroom example.'
    let id = ''
    modelProvider.script(async request => {
      if (toolResults(request.messages).size) {
        expect(messageText(latestUserMessage(request))).toBe(message)
        return { content: 'Here is the classroom example.' }
      }
      id = (await env.DB.prepare("SELECT id FROM active_tutor_runs WHERE user_id = ? AND kind = 'lesson'")
        .bind(reader.id).first<string>('id'))!
      await expectStatus(control(reader.cookie, id, 'steers', message), 204)
      return { tool_calls: [math('classroom')] }
    })
    const path = `${spacePath}/sessions/${newId()}`
    const posted = await json(await call(`${path}/turns`, {
      cookie: reader.cookie, method: 'POST',
      body: { locale: 'en', previous: 0, submissionId: newId(), question: 'Show an example.', session: { lessonId, goal: '' } },
    }))
    const reopened = () => call(path, { cookie: reader.cookie }).then(response => json(response))
    expect(posted.turn.reply.steers).toEqual([message])
    expect((await reopened()).turns[0].reply.steers).toEqual([message])
    await expectStatus(call(`${api}/account/preferences`, { cookie: reader.cookie, method: 'PUT', body: { saveAiConversations: false } }), 204)
    expect((await reopened()).turns[0].reply.steers).toBeUndefined()
    expect(await env.DB.prepare('SELECT content FROM tutor_runs WHERE id = ?').bind(id).first('content')).toBeNull()
    expect(await emptyInbox()).toBeNull()
  })

  it('streams each board tool, allows exact Keep, and discards a staged drawing with Undo all', async () => {
    const fixture = await learningFixture()
    const { reader, lessonId, lessonPath, spacePath, publishAll } = fixture
    await publishAll()
    const first = { ...drawnBox, id: newId(), text: 'Selected rectangle' }
    const second = { ...drawnBox, id: newId(), x: 310, text: 'Unselected rectangle' }
    const board = `${lessonPath}/canvas`
    await json(await call(board, { cookie: reader.cookie, method: 'PUT', body: { revision: null, items: [first, second] } }))

    modelProvider.script(request => {
      const { question } = userInput(request)
      if (question !== 'Work on the board') return undefined
      const results = toolResults(request.messages)
      if (!results.has('read')) return { tool_calls: [toolCall('read', 'read_board')] }
      if (!results.has('add')) {
        expect(results.get('read').board[1]).not.toHaveProperty('text')
        return { tool_calls: [toolCall('add', 'add_items', { items: [{ ...drawnBox, x: 150, text: 'Temporary' }, { ...drawnBox, x: 280, text: 'Keep this' }] })] }
      }
      const temporary = results.get('add').board.find((item: { text?: string }) => item.text === 'Temporary').id
      const kept = results.get('add').board.find((item: { text?: string }) => item.text === 'Keep this').id
      if (!results.has('update')) return { tool_calls: [
        toolCall('update', 'update_items', { items: [{ id: first.id, text: 'Edited rectangle' }] }),
        toolCall('arrange', 'arrange', { ids: [first.id, kept], layout: 'row' }),
        toolCall('connect', 'connect', { from: first.id, to: kept, color: 'ink' }),
        toolCall('remove', 'remove_items', { ids: [temporary] }),
        toolCall('deny', 'remove_items', { ids: [first.id] }),
      ] }
      expect(results.get('deny').error).toMatch(/only items added in this turn/i)
      return { content: 'Here is the updated board.' }
    })

    async function draw() {
      const sessionPath = `${spacePath}/sessions/${newId()}`
      const stream = await rawCall(`${sessionPath}/turns`, {
        cookie: reader.cookie, method: 'POST',
        body: { locale: 'en', previous: 0, submissionId: newId(), question: 'Work on the board', items: [first.id], session: { lessonId, goal: '' } },
      })
      const snapshots = []
      let reply
      for await (const event of events(stream)) {
        if (event.event === 'canvas') snapshots.push(JSON.parse(event.data).canvas)
        if (event.event === 'error') throw new Error(event.data)
        if (event.event === 'reply') reply = JSON.parse(event.data).turn.reply
      }
      expect(snapshots).toHaveLength(7)
      expect(snapshots[0].shapes).toEqual([])
      expect(snapshots[1].shapes).toHaveLength(2)
      expect(snapshots[2].updates[0].text).toBe('Edited rectangle')
      expect(snapshots[3].shapes[1].y).toBe(snapshots[3].updates[0].y)
      expect(snapshots[4].shapes.at(-1).kind).toBe('arrow')
      expect(snapshots[5].shapes.some((item: { text: string }) => item.text === 'Temporary')).toBe(false)
      expect(reply.canvas).toEqual(snapshots.at(-1))
      return { reply, sessionPath }
    }
    const pending = await draw()
    const discardPath = `${board}/tutor/${pending.reply.canvasOutputId}/drawing`
    const mutate = (path: string, method: string) => call(path, { cookie: reader.cookie, method, body: { revision: 0 } })
    const discarded = (await json(await mutate(discardPath, 'DELETE'))).canvas
    expect(discarded).toEqual({ revision: 0, items: [first, second] })
    const reopened = await json(await call(pending.sessionPath, { cookie: reader.cookie }))
    expect(reopened.turns[0].reply.canvas).toEqual({ shapes: [], updates: [] })
    await expectStatus(mutate(discardPath, 'PUT'), 409)

    const staged = await draw()
    const committed = (await json(await mutate(`${board}/tutor/${staged.reply.canvasOutputId}/drawing`, 'PUT'))).canvas
    expect(committed.tutorItems.map((entry: { item: unknown }) => entry.item)).toEqual(expect.arrayContaining([
      ...staged.reply.canvas.shapes, ...staged.reply.canvas.updates,
    ]))
  })
})

describe('pi prompt caching', () => {
  for (const [provider, model, endpoint] of [
    ['anthropic', 'claude-haiku-4-5', providerEndpoint.replace(/\/v1$/, '')],
    ['openrouter', 'anthropic/claude-haiku-4.5', providerEndpoint],
  ] as const) {
    it(`uses ${provider} cache breakpoints with a stable prompt prefix`, async () => {
      const settings: HostedAiSettings = {
        provider, endpoint, credentialId: null, model, maxTokens: null, temperature: null, topP: null,
        reasoningEffort: null, timeoutSeconds: 15, retries: 0,
      }
      const connection = hostedModel(profileModel(settings)!, settings, staffApiKey)
      const prefix = {
        instructions: 'Stable teaching guide.',
        context: { lesson: 'Stable lesson' },
        history: [{ message: 'Previous question', explanation: 'Previous answer' }],
        maxTokens: tutorLimits.replyTokens, dailyTokens: 10_000,
      }
      for (const question of ['Question A', 'Question B']) {
        expect(await explainWithTutor(connection, { ...prefix, message: question, turnData: { passage: question } }, { skills: [] }))
          .toEqual({ explanation: 'Cached tutor reply.' })
      }
      const [first, second] = modelProvider.messagesRequests
      expect(first?.system).toEqual(second?.system)
      expect(first?.system[0]).toMatchObject({ text: 'Stable teaching guide.', cache_control: { type: 'ephemeral' } })
      expect(first?.messages.slice(0, -1)).toEqual(second?.messages.slice(0, -1))
      expect(JSON.stringify(first?.messages.slice(0, -1))).toMatch(/Stable lesson.*Previous question.*Previous answer/)
      expect(first?.messages.at(-1).content.at(-1)).toMatchObject({
        text: expect.stringMatching(/Question A$/), cache_control: { type: 'ephemeral' },
      })
      expect(second?.messages.at(-1).content.at(-1)).toMatchObject({
        text: expect.stringMatching(/Question B$/), cache_control: { type: 'ephemeral' },
      })
    })
  }
})
