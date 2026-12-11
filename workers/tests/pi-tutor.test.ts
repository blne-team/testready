import { env } from 'cloudflare:workers'
import { newId, tutorLimits, type CanvasItem, type HostedAiSettings } from '@testready/shared'
import { EventSourceParserStream } from 'eventsource-parser/stream'
import { beforeEach, describe, expect, it, onTestFinished } from 'vitest'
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
const emptyInbox = (userId: string) => env.DB.prepare('SELECT 1 FROM tutor_steers WHERE user_id = ?').bind(userId).first()
const recordedTurn = (userId: string) => env.DB.prepare('SELECT 1 FROM tutor_turns WHERE user_id = ?').bind(userId).first()
const latestRun = (userId: string) => env.DB.prepare('SELECT status, trace FROM tutor_runs WHERE user_id = ? ORDER BY id DESC').bind(userId)
  .first<{ status: number; trace: string }>()
/** Changes the site default profile, which `seedModelProfile` creates for each test. */
const setDefaultProfile = (settings: string) =>
  sql(`UPDATE hosted_ai_profiles SET settings = json_set(settings, ${settings}) WHERE id = (SELECT active_profile FROM hosted_ai_settings WHERE id = 1)`)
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

  it('asks for an answer without tools on the last step, and reports a model that keeps calling them', async () => {
    const alice = await learner()
    modelProvider.script(request => request.tool_choice === 'none'
      ? { content: 'The answer after every step.' } : { tool_calls: [math(`calc-${modelProvider.calls.length}`)] })
    expect(await json(await settledTutorReply(await search(alice.cookie)))).toMatchObject({ explanation: 'The answer after every step.' })
    expect(modelProvider.calls.map(entry => entry.body?.tool_choice)).toEqual([...Array(tutorLimits.steps - 1).fill('auto'), 'none'])

    modelProvider.calls.length = 0
    modelProvider.script(() => ({ tool_calls: [math(`calc-${modelProvider.calls.length}`)] }))
    const reply = await settledTutorReply(await search(alice.cookie))
    expect(await json(reply, 502)).toEqual({ error: 'tutor_reply_limit' })
    expect(modelProvider.calls).toHaveLength(tutorLimits.steps)
    const run = await latestRun(alice.id)
    expect(run?.status).toBe(502)
    // The last step's tool call was refused, since no request could follow it.
    expect(JSON.parse(run!.trace).toolCalls.at(-1)).toMatchObject({ name: 'calculate', ok: false })
  })

  it('stops on the turn output budget and the remaining daily allowance, counting each request as it ends', async () => {
    const alice = await learner()
    const { usageDay } = await import('../src/ai/learner-model')
    const used = () => env.DB.prepare('SELECT tokens FROM ai_daily_usage WHERE user_id = ? AND day = ?').bind(alice.id, usageDay()).first<number>('tokens')
    await setDefaultProfile("'$.maxTokens', 16")
    modelProvider.script(() => ({ tool_calls: [math(`calc-${modelProvider.calls.length}`)] }))
    expect(await json(await settledTutorReply(await search(alice.cookie)), 502)).toEqual({ error: 'tutor_reply_limit' })
    expect(modelProvider.calls.map(entry => entry.body?.max_tokens)).toEqual([16, 8])
    // The provider double reports 12 input and 8 output tokens per request.
    expect(await used()).toBe(40)
    await setDefaultProfile("'$.maxTokens', 100")
    const dailyTokens = await env.DB.prepare('SELECT daily_tokens FROM hosted_ai_settings WHERE id = 1').first<number>('daily_tokens')
    onTestFinished(() => sql('UPDATE hosted_ai_settings SET daily_tokens = ? WHERE id = 1', dailyTokens).then(() => undefined))
    await sql('UPDATE hosted_ai_settings SET daily_tokens = 1000 WHERE id = 1')
    await sql('UPDATE ai_daily_usage SET tokens = 980 WHERE user_id = ? AND day = ?', alice.id, usageDay())
    modelProvider.calls.length = 0
    expect(await json(await settledTutorReply(await search(alice.cookie)), 429)).toEqual({ error: 'ai_daily_limit' })
    expect(modelProvider.calls.map(entry => entry.body?.max_tokens)).toEqual([20])
    expect(await used()).toBe(1000)
  })

  it('ends a run whose access ends between model requests with the access answer', async () => {
    const alice = await learner()
    modelProvider.script(request => toolResults(request.messages).size ? { content: 'Never sent.' } : { tool_calls: [math('first')] })
    modelProvider.duringNextInference(() => sql("DELETE FROM account_permissions WHERE user_id = ? AND permission = 'search.explain'", alice.id))
    expect(await json(await settledTutorReply(await search(alice.cookie)), 403)).toEqual({ error: 'not_allowed' })
    expect(modelProvider.calls).toHaveLength(1)
    expect(await recordedTurn(alice.id)).toBeNull()
  })

  it('times out a provider that does not respond within the profile timeout', async () => {
    const alice = await learner()
    await setDefaultProfile("'$.timeoutSeconds', 0.2, '$.retries', 0")
    modelProvider.script(async () => {
      await new Promise(resolve => setTimeout(resolve, 1000))
      return { content: 'Too late.' }
    })
    expect(await json(await settledTutorReply(await search(alice.cookie)), 502)).toEqual({ error: 'ai_completion_failed' })
    const run = await latestRun(alice.id)
    expect(JSON.parse(run!.trace).modelRounds).toMatchObject([{ outcome: 'error' }])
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
    expect(await emptyInbox(alice.id)).toBeNull()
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
    expect(await recordedTurn(alice.id)).toBeNull()
    expect(await env.DB.prepare('SELECT status FROM tutor_runs WHERE id = ?').bind(id).first('status')).toBe(409)
    expect(await emptyInbox(alice.id)).toBeNull()
    expect(modelProvider.calls).toHaveLength(1)

  })

  it('does not transmit an attachment to a text-only profile', async () => {
    const alice = await learner()
    expect((await account(alice.cookie)).tutorModel).toEqual({ acceptsImages: false })
    await askSearchTutor(alice.cookie, { query: 'Explain the text.', locale: 'en', image: tutorImage })
    expect(modelProvider.calls).toHaveLength(1)
    expect(JSON.stringify(modelProvider.lastChat().body.messages)).not.toContain('data:image')
  })
})

describe('board tools over the tutor stream', () => {
  beforeEach(() => seedModelProfile())

  it('reports board collisions to the model so it can move an overlapping label', async () => {
    const { reader, lectureId, lecturePath, sessions, publishAll } = await learningFixture()
    await publishAll()
    const left = { ...drawnBox, id: newId(), x: 0, y: 0 }
    const right = { ...left, id: newId(), x: 360 }
    const existing = { ...left, id: newId(), kind: 'text', x: 160, y: 52, width: 60, height: 30 }
    const untouched = { ...existing, id: newId(), x: 155, y: 65, width: 32 }
    await json(await call(`${lecturePath}/canvas`, {
      cookie: reader.cookie, method: 'PUT', body: { revision: null, items: [left, right, existing, untouched] },
    }))

    const crossingLabel = { kind: 'text', color: 'ink', text: 'Across the arrow', x: 190, y: 33, width: 85, height: 32 }
    const shapeLabel = { ...crossingLabel, text: 'Inside the shape', x: 20, y: 20, width: 60, height: 20 }
    modelProvider.script(request => {
      const results = toolResults(request.messages)
      if (!results.has('read')) return { tool_calls: [toolCall('read', 'read_board')] }
      expect(results.get('read').collisions).toEqual([])
      if (!results.has('arrow')) return { tool_calls: [toolCall('arrow', 'connect', { from: left.id, to: right.id, color: 'ink' })] }
      const connected = results.get('arrow')
      expect(connected.collisions).toEqual([])
      if (!results.has('labels')) return { tool_calls: [toolCall('labels', 'add_items', { items: [crossingLabel, shapeLabel] })] }

      const arrow = connected.board.find((item: CanvasItem) => item.kind === 'arrow')
      const labels = results.get('labels')
      const label = labels.board.find((item: CanvasItem) => item.text === crossingLabel.text)
      expect(labels.collisions).toEqual([[existing.id, label.id], [arrow.id, label.id]])
      if (!results.has('move')) {
        return { tool_calls: [toolCall('move', 'update_items', { items: [{ id: label.id, y: 105 }] })] }
      }
      expect(results.get('move').collisions).toEqual([])
      return { content: 'The labels are in place.' }
    })

    const response = await rawCall(`${sessions}/${newId()}/turns`, {
      cookie: reader.cookie, method: 'POST',
      body: { locale: 'en', previous: 0, submissionId: newId(), question: 'Label the board.', items: [existing.id], session: { lectureId, goal: '' } },
    })
    const { turn } = await json(await settledTutorReply(response))
    expect(turn.reply.explanation).toBe('The labels are in place.')
    expect(turn.reply.canvas.shapes).toContainEqual(expect.objectContaining({ text: crossingLabel.text, y: 105 }))
  })

  it('stops a Learning run on request, and only for the learner who started it', async () => {
    const { reader, peer, sessions, publishAll } = await learningFixture()
    await publishAll()
    let id = ''
    modelProvider.script(async () => {
      id = (await env.DB.prepare("SELECT id FROM active_tutor_runs WHERE user_id = ? AND kind = 'learning'").bind(reader.id).first<string>('id'))!
      await expectStatus(control(peer.cookie, id, 'steers', 'Not mine.'), 404)
      await expectStatus(control(peer.cookie, id, 'stop'), 404)
      await expectStatus(control(reader.cookie, id, 'stop'), 204)
      return { tool_calls: [math('ignored')] }
    })
    const chat = `${sessions}/${newId()}`
    const stream = await rawCall(`${chat}/turns`, {
      cookie: reader.cookie, method: 'POST', body: { locale: 'en', previous: 0, submissionId: newId(), question: 'Stop me.', session: { goal: '' } },
    })
    expect(await json(await settledTutorReply(stream), 409)).toEqual({ error: 'tutor_stopped' })
    expect((await call(chat, { cookie: reader.cookie })).status).toBe(404)
    expect(await env.DB.prepare('SELECT kind, status FROM tutor_runs WHERE id = ?').bind(id).first()).toEqual({ kind: 'learning', status: 409 })
  })

  it('records a steer in a Learning exchange and clears it on opt-out', async () => {
    const { reader, lectureId, sessions, publishAll } = await learningFixture()
    await publishAll()
    const message = 'Use the classroom example.'
    let id = ''
    modelProvider.script(async request => {
      if (toolResults(request.messages).size) {
        expect(messageText(latestUserMessage(request))).toBe(message)
        return { content: 'Here is the classroom example.' }
      }
      id = (await env.DB.prepare("SELECT id FROM active_tutor_runs WHERE user_id = ? AND kind = 'learning'")
        .bind(reader.id).first<string>('id'))!
      await expectStatus(control(reader.cookie, id, 'steers', message), 204)
      return { tool_calls: [math('classroom')] }
    })
    const path = `${sessions}/${newId()}`
    const posted = await json(await call(`${path}/turns`, {
      cookie: reader.cookie, method: 'POST',
      body: { locale: 'en', previous: 0, submissionId: newId(), question: 'Show an example.', session: { lectureId, goal: '' } },
    }))
    const reopened = () => call(path, { cookie: reader.cookie }).then(response => json(response))
    expect(posted.turn.reply.steers).toEqual([message])
    expect((await reopened()).turns[0].reply.steers).toEqual([message])
    await expectStatus(call(`${api}/account/preferences`, { cookie: reader.cookie, method: 'PUT', body: { saveAiConversations: false } }), 204)
    expect((await reopened()).turns[0].reply.steers).toBeUndefined()
    expect(await env.DB.prepare('SELECT content FROM tutor_runs WHERE id = ?').bind(id).first('content')).toBeNull()
    expect(await emptyInbox(reader.id)).toBeNull()
  })

  it('streams each board tool, allows exact Keep, and discards a staged drawing with Undo all', async () => {
    const fixture = await learningFixture()
    const { reader, lectureId, lecturePath, sessions, publishAll, baseItem } = fixture
    await publishAll()
    const first = { ...drawnBox, id: newId(), text: 'Selected rectangle' }
    const second = { ...drawnBox, id: newId(), x: 310, text: 'Unselected rectangle' }
    const board = `${lecturePath}/canvas`
    await json(await call(board, { cookie: reader.cookie, method: 'PUT', body: { revision: null, items: [first, second] } }))

    modelProvider.script(request => {
      const { question } = userInput(request)
      if (question !== 'Work on the board') return undefined
      const results = toolResults(request.messages)
      if (!results.has('read')) return { tool_calls: [toolCall('read', 'read_board')] }
      if (!results.has('add')) {
        expect(results.get('read').board.slice(0, 3).map((item: { id: string }) => item.id)).toEqual([baseItem.id, first.id, second.id])
        expect(results.get('read').board[2]).not.toHaveProperty('text')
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
      const sessionPath = `${sessions}/${newId()}`
      const stream = await rawCall(`${sessionPath}/turns`, {
        cookie: reader.cookie, method: 'POST',
        body: { locale: 'en', previous: 0, submissionId: newId(), question: 'Work on the board', items: [first.id], session: { lectureId, goal: '' } },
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
    expect(discarded).toEqual({ revision: 0, items: [first, second], base: [baseItem] })
    const reopened = await json(await call(pending.sessionPath, { cookie: reader.cookie }))
    expect(reopened.turns[0].reply.canvas).toEqual({ shapes: [], updates: [] })
    await expectStatus(mutate(discardPath, 'PUT'), 409)

    const staged = await draw()
    const committed = (await json(await mutate(`${board}/tutor/${staged.reply.canvasOutputId}/drawing`, 'PUT'))).canvas
    expect(committed.tutorItems.map((entry: { item: unknown }) => entry.item)).toEqual(expect.arrayContaining([
      ...staged.reply.canvas.shapes, ...staged.reply.canvas.updates,
    ]))
    // A kept drawing is no longer offered when the chat is reopened.
    expect((await json(await call(staged.sessionPath, { cookie: reader.cookie }))).turns[0].reply.canvas).toEqual({ shapes: [], updates: [] })

    // The tutor's edit of the selected rectangle is kept in two outputs; removing the item removes every version of it.
    const again = await draw()
    const both = (await json(await call(`${board}/tutor/${again.reply.canvasOutputId}/drawing`, {
      cookie: reader.cookie, method: 'PUT', body: { revision: committed.revision },
    }))).canvas
    const keptIds = (canvas: { tutorItems?: { item: { id: string } }[] }) => canvas.tutorItems?.map(entry => entry.item.id) ?? []
    const removeKept = (remove: string[], revision: number) => call(`${board}/tutor`, { cookie: reader.cookie, method: 'DELETE', body: { revision, remove } })
    expect((await removeKept([], both.revision)).status).toBe(400)
    await expectStatus(removeKept([newId()], both.revision), 409)
    const trimmed = (await json(await removeKept([first.id], both.revision))).canvas
    expect(keptIds(trimmed)).not.toContain(first.id)
    expect(keptIds(trimmed)).toHaveLength(keptIds(both).length - 1)
    const cleared = (await json(await removeKept(keptIds(trimmed), trimmed.revision))).canvas
    expect(cleared.tutorItems).toBeUndefined()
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
        context: { lecture: 'Stable lecture' },
        history: [{ message: 'Previous question', explanation: 'Previous answer' }],
        maxTokens: tutorLimits.replyTokens,
      }
      const learnerModel = { hosted: connection, remaining: 10_000, record: async () => 10_000 }
      for (const question of ['Question A', 'Question B']) {
        expect(await explainWithTutor(learnerModel, { ...prefix, message: question, turnData: { passage: question } }, { skills: [] }))
          .toEqual({ explanation: 'Cached tutor reply.' })
      }
      const [first, second] = modelProvider.messagesRequests
      expect(first?.system).toEqual(second?.system)
      expect(first?.system[0]).toMatchObject({ text: 'Stable teaching guide.', cache_control: { type: 'ephemeral' } })
      expect(first?.messages.slice(0, -1)).toEqual(second?.messages.slice(0, -1))
      expect(JSON.stringify(first?.messages.slice(0, -1))).toMatch(/Stable lecture.*Previous question.*Previous answer/)
      expect(first?.messages.at(-1).content.at(-1)).toMatchObject({
        text: expect.stringMatching(/Question A$/), cache_control: { type: 'ephemeral' },
      })
      expect(second?.messages.at(-1).content.at(-1)).toMatchObject({
        text: expect.stringMatching(/Question B$/), cache_control: { type: 'ephemeral' },
      })
    })
  }
})
