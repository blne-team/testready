import { env } from 'cloudflare:workers'
import { hostedAiProfileLimits, newId, secondMs, tutorLimits, type BoardItem } from '@testready/shared'
import { EventSourceParserStream } from 'eventsource-parser/stream'
import { beforeAll, describe, expect, it, onTestFinished } from 'vitest'
import { keepSiteDefault, seedModelProfile, spendAllowance } from './helpers/ai'
import { account, api, call, expectStatus, json, settledTutorReply } from './helpers/api'
import { latestUserMessage, messageText, requestTokens, toolCall, toolResults, userInput } from './helpers/completion'
import { grant, signedIn, sql, searching } from './helpers/fixtures'
import { drawnBox, learningFixture } from './helpers/learning'
import { hostedModel, profileModel, type ProfileSettings } from '../src/ai/model'
import { explainWithTutor } from '../src/tutor/agent'
import { activeTutorRun } from '../src/tutor/control'
import type { RequestContext } from '../src/platform/http'
import { modelProvider, providerEndpoint, staffApiKey } from './helpers/model-provider'
import { askSearchTutor, askTutor, conversationPath, streamTutor, tutorImage } from './helpers/tutor'

const learner = (name = 'alice') => signedIn(name, { permissions: searching })
const math = (id: string) => toolCall(id, 'calculate', { operation: 'add', left: 2, right: 3 })
const search = (cookie: string) => streamTutor(cookie, { kind: 'search', question: 'Explain the result.' })
const control = (cookie: string, id: string, action: 'steers' | 'stop', text?: string) =>
  call(`${api}/tutor/runs/${id}/${action}`, { cookie, method: 'POST', body: text === undefined ? undefined : { text } })
const emptyInbox = (userId: string) => env.DB.prepare('SELECT 1 FROM tutor_steers WHERE user_id = ?').bind(userId).first()
const recordedTurn = (userId: string) => env.DB.prepare(`SELECT 1 FROM tutor_turns t JOIN tutor_conversations c ON c.id = t.conversation_id
  WHERE c.user_id = ?`).bind(userId).first()
const latestRun = (userId: string) => env.DB.prepare('SELECT status, trace FROM tutor_runs WHERE user_id = ? ORDER BY id DESC').bind(userId)
  .first<{ status: number; trace: string }>()
/** Makes a profile of the running test's own the site default until the test ends (`keepSiteDefault`), for a test that changes it. */
async function ownDefaultProfile() {
  await keepSiteDefault()
  await seedModelProfile()
}
/** Changes the site default profile, which a test makes its own first (`ownDefaultProfile`). */
const setDefaultProfile = (settings: string) =>
  sql(`UPDATE hosted_ai_profiles SET ${settings} WHERE id = (SELECT active_profile FROM hosted_ai_settings WHERE id = 1)`)
const events = (response: Response) => response.body!.pipeThrough(new TextDecoderStream()).pipeThrough(new EventSourceParserStream())

beforeAll(() => seedModelProfile())

describe('pi agent in a hosted tutor run', () => {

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
    expect((await json(await settledTutorReply(await search(alice.cookie)))).turn.reply).toMatchObject({ explanation: 'The answer after every step.' })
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
    await ownDefaultProfile()
    const alice = await learner()
    const used = () => env.DB.prepare('SELECT tokens FROM ai_daily_usage WHERE user_id = ?').bind(alice.id).first<number>('tokens')
    await setDefaultProfile('max_tokens = 16')
    modelProvider.script(() => ({ tool_calls: [math(`calc-${modelProvider.calls.length}`)] }))
    expect(await json(await settledTutorReply(await search(alice.cookie)), 502)).toEqual({ error: 'tutor_reply_limit' })
    expect(modelProvider.calls.map(entry => entry.body?.max_tokens)).toEqual([16, 8])
    expect(await used()).toBe(2 * requestTokens)
    await setDefaultProfile('max_tokens = 100')
    const dailyTokens = await env.DB.prepare('SELECT daily_tokens FROM hosted_ai_settings WHERE id = 1').first<number>('daily_tokens')
    onTestFinished(() => sql('UPDATE hosted_ai_settings SET daily_tokens = ? WHERE id = 1', dailyTokens).then(() => undefined))
    await sql('UPDATE hosted_ai_settings SET daily_tokens = 1000 WHERE id = 1')
    await spendAllowance(alice.id, 1000 - requestTokens)
    modelProvider.calls.length = 0
    expect(await json(await settledTutorReply(await search(alice.cookie)), 429)).toEqual({ error: 'ai_daily_limit' })
    expect(modelProvider.calls.map(entry => entry.body?.max_tokens)).toEqual([requestTokens])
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
    await ownDefaultProfile()
    const alice = await learner()
    const { min } = hostedAiProfileLimits.timeoutSeconds
    await setDefaultProfile(`timeout_seconds = ${min}, retries = 0`)
    modelProvider.script(async () => {
      await new Promise(resolve => setTimeout(resolve, (min + 1) * secondMs))
      return { content: 'Too late.' }
    })
    expect(await json(await settledTutorReply(await search(alice.cookie)), 502)).toEqual({ error: 'ai_completion_failed' })
    const run = await latestRun(alice.id)
    expect(JSON.parse(run!.trace).modelRounds).toMatchObject([{ outcome: 'error' }])
  })

  it('claims steers once after the current tool round, within the steer limits', async () => {
    const alice = await learner()
    const steers = [...Array.from({ length: tutorLimits.steers - 1 }, (_, index) => `Detail ${index + 1}.`), 'Use apples.']
    let id = ''
    modelProvider.script(async request => {
      if (toolResults(request.messages).size) {
        expect(messageText(latestUserMessage(request))).toBe('Use apples.')
        expect(toolResults(request.messages).get('first')).toEqual({ value: 5 })
        return { content: 'Five apples.' }
      }
      id = (await env.DB.prepare('SELECT id FROM active_tutor_runs WHERE user_id = ?').bind(alice.id).first<string>('id'))!
      await expectStatus(control(alice.cookie, id, 'steers', 'x'.repeat(tutorLimits.steerChars + 1)), 400)
      for (const text of steers) await expectStatus(control(alice.cookie, id, 'steers', text), 204)
      await expectStatus(control(alice.cookie, id, 'steers', 'Over the limit.'), 429)
      return { tool_calls: [math('first')] }
    })
    const stream = await search(alice.cookie)
    const { turn } = await json(await settledTutorReply(stream))
    expect(turn.reply).toMatchObject({ explanation: 'Five apples.', steers })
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

  it('reports a failed stop check as an error, not as a stop', async () => {
    const failure = new Error('D1 is unavailable')
    const db = { prepare: () => { throw failure } } as unknown as D1Database
    const c = { env: { DB: db }, get: () => ({ id: newId() }) } as unknown as RequestContext
    const active = activeTutorRun(c, newId(), 'search', newId())
    await expect(active.checkStop()).rejects.toBe(failure)
    expect(active.signal.aborted).toBe(false)
  })

  it('does not transmit an attachment to a text-only profile', async () => {
    const alice = await learner()
    expect((await account(alice.cookie)).tutorModel).toEqual({ acceptsImages: false })
    await askSearchTutor(alice.cookie, { question: 'Explain the text.', image: tutorImage })
    expect(modelProvider.calls).toHaveLength(1)
    expect(JSON.stringify(modelProvider.lastChat().body.messages)).not.toContain('data:image')
  })
})

/** The published learning fixture with a board of the reader's own holding `items`, at revision 1. */
async function readersBoard(items: object[]) {
  const fixture = await learningFixture()
  await fixture.publishAll()
  await grant(fixture.reader.id, 'learning.boards')
  const boardId = newId()
  const board = `${fixture.learningPath}/boards/${boardId}`
  await expectStatus(call(board, { cookie: fixture.reader.cookie, method: 'PUT', body: { title: 'Windings' } }), 200)
  await expectStatus(call(`${board}/items`, { cookie: fixture.reader.cookie, method: 'PUT', body: { revision: 0, put: items, remove: [] } }), 200)
  return { ...fixture, boardId, board }
}

describe('board tools over the tutor stream', () => {

  it('reports board collisions to the model so it can move an overlapping label', async () => {
    const left = { ...drawnBox, id: newId(), box: { ...drawnBox.box, x: 0, y: 0 } }
    const right = { ...left, id: newId(), box: { ...left.box, x: 360 } }
    const existing = { id: newId(), kind: 'text', color: 'ink', text: 'Existing', box: { x: 160, y: 52, width: 60, height: 30 } }
    const untouched = { ...existing, id: newId(), box: { x: 155, y: 65, width: 32, height: 30 } }
    const { reader, boardId, learningId } = await readersBoard([left, right, existing, untouched])

    const crossingLabel = { kind: 'label', color: 'ink', text: 'Across the arrow', box: { x: 190, y: 33, width: 85, height: 32 } }
    const shapeLabel = { ...crossingLabel, text: 'Inside the shape', box: { x: 20, y: 20, width: 60, height: 20 } }
    modelProvider.script(request => {
      const results = toolResults(request.messages)
      if (!results.has('read')) return { tool_calls: [toolCall('read', 'read_board')] }
      expect(results.get('read').collisions).toEqual([])
      if (!results.has('arrow')) return { tool_calls: [toolCall('arrow', 'connect', { from: left.id, to: right.id, color: 'ink' })] }
      const connected = results.get('arrow')
      expect(connected.collisions).toEqual([])
      if (!results.has('labels')) return { tool_calls: [toolCall('labels', 'add_items', { items: [crossingLabel, shapeLabel] })] }

      const arrow = connected.board.find((item: BoardItem) => item.kind === 'arrow')
      const labels = results.get('labels')
      const label = labels.board.find((item: { text?: string }) => item.text === crossingLabel.text)
      expect(labels.collisions).toEqual([[existing.id, label.id], [arrow.id, label.id]])
      if (!results.has('move')) {
        return { tool_calls: [toolCall('move', 'update_items', { items: [{ id: label.id, box: { ...crossingLabel.box, y: 105 } }] })] }
      }
      expect(results.get('move').collisions).toEqual([])
      return { content: 'The labels are in place.' }
    })

    const { turn } = await json(await askTutor(reader.cookie, {
      kind: 'learning', question: 'Label the board.', board: { pageSpots: [], selection: [existing.id] }, place: { learningId, boardId },
    }))
    expect(turn.reply.explanation).toBe('The labels are in place.')
    expect(turn.reply.proposal.shapes).toContainEqual(expect.objectContaining({ text: crossingLabel.text, box: { ...crossingLabel.box, y: 105 } }))
    // The arrow runs between the two boxes' centres, its points in percent of its own box.
    expect(turn.reply.proposal.shapes).toContainEqual(expect.objectContaining({
      kind: 'arrow', box: { x: 65, y: 42.5, width: 360, height: 16 }, points: [0, 0, 100, 0] }))
  })

  it('stops a Learning run on request, and only for the learner who started it', async () => {
    const { reader, peer, learningId, publishAll } = await learningFixture()
    await publishAll()
    let id = ''
    modelProvider.script(async () => {
      id = (await env.DB.prepare("SELECT id FROM active_tutor_runs WHERE user_id = ? AND kind = 'learning'").bind(reader.id).first<string>('id'))!
      await expectStatus(control(peer.cookie, id, 'stop'), 404)
      await expectStatus(control(reader.cookie, id, 'stop'), 204)
      return { tool_calls: [math('ignored')] }
    })
    const chat = newId()
    expect(await json(await askTutor(reader.cookie, { kind: 'learning', question: 'Stop me.', place: { learningId } }, chat), 409))
      .toEqual({ error: 'tutor_stopped' })
    expect((await call(conversationPath(chat), { cookie: reader.cookie })).status).toBe(404)
    expect(await env.DB.prepare('SELECT kind, status FROM tutor_runs WHERE id = ?').bind(id).first()).toEqual({ kind: 'learning', status: 409 })
  })

  it('records a steer in a Learning exchange and clears it on opt-out', async () => {
    const { reader, learningId, lectureId, publishAll } = await learningFixture()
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
    const chat = newId()
    const posted = await json(await askTutor(reader.cookie, { kind: 'learning', question: 'Show an example.', place: { learningId, lectureId } }, chat))
    const reopened = () => call(conversationPath(chat), { cookie: reader.cookie }).then(response => json(response))
    expect(posted.turn.reply.steers).toEqual([message])
    expect((await reopened()).turns[0].reply.steers).toEqual([message])
    await expectStatus(call(`${api}/account/preferences`, { cookie: reader.cookie, method: 'PUT', body: { saveAiConversations: false } }), 204)
    expect((await reopened()).turns[0].reply.steers).toBeUndefined()
    expect(await env.DB.prepare('SELECT content FROM tutor_runs WHERE id = ?').bind(id).first('content')).toBeNull()
    expect(await emptyInbox(reader.id)).toBeNull()
  })

  it('streams each board tool, allows exact Keep, and discards a staged drawing with Undo all', async () => {
    const labelled = (text: string, x = drawnBox.box.x) => ({ kind: 'label', box: { ...drawnBox.box, x }, text, color: 'blue' })
    const first = { ...labelled('Selected label'), id: newId() }
    const second = { ...labelled('Unselected label', 310), id: newId() }
    const fixture = await readersBoard([first, second])
    const { reader, boardId, learningId } = fixture
    const board = `${fixture.board}/items`
    const proposals = `${fixture.board}/proposals`

    modelProvider.script(request => {
      const { question } = userInput(request)
      if (question !== 'Work on the board') return undefined
      const results = toolResults(request.messages)
      if (!results.has('read')) return { tool_calls: [toolCall('read', 'read_board')] }
      if (!results.has('add')) {
        expect(results.get('read').board.slice(0, 2).map((item: { id: string }) => item.id)).toEqual([first.id, second.id])
        // The tutor reads every item's words, selected or not.
        expect(results.get('read').board[1]).toHaveProperty('text', 'Unselected label')
        return { tool_calls: [toolCall('add', 'add_items', { items: [labelled('Temporary', 150), labelled('Keep this', 280)] })] }
      }
      const temporary = results.get('add').board.find((item: { text?: string }) => item.text === 'Temporary').id
      const kept = results.get('add').board.find((item: { text?: string }) => item.text === 'Keep this').id
      if (!results.has('update')) return { tool_calls: [
        toolCall('update', 'update_items', { items: [{ id: first.id, text: 'Edited label' }] }),
        toolCall('arrange', 'arrange', { ids: [first.id, kept], layout: 'row' }),
        toolCall('connect', 'connect', { from: first.id, to: kept, color: 'ink' }),
        toolCall('remove', 'remove_items', { ids: [temporary] }),
        toolCall('deny', 'remove_items', { ids: [first.id] }),
      ] }
      expect(results.get('deny').error).toMatch(/only items added in this turn/i)
      return { content: 'Here is the updated board.' }
    })

    async function draw() {
      const chat = newId()
      const stream = await streamTutor(reader.cookie, {
        kind: 'learning', question: 'Work on the board', board: { pageSpots: [], selection: [first.id] }, place: { learningId, boardId },
      }, chat)
      const snapshots = []
      let reply
      for await (const event of events(stream)) {
        if (event.event === 'proposal') snapshots.push(JSON.parse(event.data).proposal)
        if (event.event === 'error') throw new Error(event.data)
        if (event.event === 'reply') reply = JSON.parse(event.data).turn.reply
      }
      expect(snapshots).toHaveLength(7)
      expect(snapshots[0].shapes).toEqual([])
      expect(snapshots[1].shapes).toHaveLength(2)
      expect(snapshots[2].updates[0].text).toBe('Edited label')
      expect(snapshots[3].shapes[1].box.y).toBe(snapshots[3].updates[0].box.y)
      expect(snapshots[4].shapes.at(-1).kind).toBe('arrow')
      expect(snapshots[5].shapes.some((item: { text: string }) => item.text === 'Temporary')).toBe(false)
      expect(reply.proposal).toEqual(snapshots.at(-1))
      return { reply, chat }
    }
    const pending = await draw()
    const discardPath = `${proposals}/${pending.reply.proposalId}`
    const keep = (path: string, revision: number) => call(path, { cookie: reader.cookie, method: 'PUT', body: { revision } })
    const read = async () => (await json(await call(board, { cookie: reader.cookie }))).content
    await expectStatus(call(discardPath, { cookie: reader.cookie, method: 'DELETE' }), 204)
    expect(await read()).toEqual({ revision: 1, items: [first, second], nextCursor: null })
    const reopened = await json(await call(conversationPath(pending.chat), { cookie: reader.cookie }))
    expect(reopened.turns[0].reply).not.toHaveProperty('proposal')
    await expectStatus(keep(discardPath, 1), 409)
    expect((await call(discardPath, { cookie: reader.cookie, method: 'DELETE' })).status).toBe(404)

    // Keeping a drawing writes its items into the board's own: the edit in place of the selected label, the new shapes
    // after the learner's items, in the order they were made.
    const staged = await draw()
    const kept = await json(await keep(`${proposals}/${staged.reply.proposalId}`, 1))
    const plain = (items: BoardItem[]) => items.map(({ evidence: _evidence, ...item }) => item)
    expect(kept.revision).toBe(2)
    expect(plain(kept.kept)).toEqual([...staged.reply.proposal.updates, ...staged.reply.proposal.shapes])
    const committed = await read()
    expect(plain(committed.items)).toEqual([...staged.reply.proposal.updates, second, ...staged.reply.proposal.shapes])
    // A kept drawing is no longer offered when the conversation is reopened.
    expect((await json(await call(conversationPath(staged.chat), { cookie: reader.cookie }))).turns[0].reply).not.toHaveProperty('proposal')

    // The tutor works on kept items as on the learner's, and the learner erases them as their own.
    const again = await draw()
    expect((await json(await keep(`${proposals}/${again.reply.proposalId}`, committed.revision))).revision).toBe(3)
    const both = await read()
    expect(both.items).toHaveLength(committed.items.length + again.reply.proposal.shapes.length)
    const rest = plain(both.items).filter(item => item.id !== first.id)
    expect(await json(await call(board, { cookie: reader.cookie, method: 'PUT', body: { revision: both.revision, put: [], remove: [first.id] } })))
      .toEqual({ revision: 4 })
    expect(plain((await read()).items)).toEqual(rest)
  })
})

describe('pi prompt caching', () => {
  it('places cache breakpoints after a stable prompt prefix', async () => {
    const settings: ProfileSettings = {
      provider: 'anthropic', endpoint: providerEndpoint.replace(/\/v1$/, ''), credentialId: newId(), model: 'claude-haiku-4-5',
      maxTokens: null, temperature: null, topP: null,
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
})
