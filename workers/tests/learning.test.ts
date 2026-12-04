import { seedModelProfile } from './helpers/ai'
import { createExecutionContext, waitOnExecutionContext } from 'cloudflare:test'
import { env } from 'cloudflare:workers'
import { beforeEach, describe, expect, it } from 'vitest'
import app from '../src/app'
import { api, call, expectStatus, json, manage, settledTutorReply, streamStatus, upload } from './helpers/api'
import { historyTurns, systemPrompt, toolCall, toolResults, userInput } from './helpers/completion'
import { command, signedIn, sql, startAttempt } from './helpers/fixtures'
import {
  type LearningFixture, learningFixture, proposedNote, recordedQuestion, scriptCanvasDrawing, sendTurn, sourceText, unlinkedText,
} from './helpers/learning'
import { canvasSizes, newId } from '@testready/shared'
import { boardNotePrefix, modelProvider } from './helpers/model-provider'
import { contentParts, explainPractice, tutorImage } from './helpers/tutor'
import { fishAudioDouble, transcript } from './helpers/fish-audio'

const grant = (id: string, ...permissions: string[]) =>
  sql('INSERT INTO account_permissions (user_id, permission) SELECT ?, value FROM json_each(?)', id, JSON.stringify(permissions))

/** Saves the reader's first lesson canvas with one note. */
async function readerCanvas(fixture: LearningFixture) {
  const note = { id: newId(), kind: 'note', x: 40, y: -240, width: 260, height: 200, text: 'My private notes', color: 'amber' }
  const body = { revision: null, items: [note] }
  return (await json(await call(`${fixture.lessonPath}/canvas`, { cookie: fixture.reader.cookie, method: 'PUT', body }))).canvas
}

beforeEach(() => seedModelProfile('openai/gpt-4o', 'openrouter'))

describe('learning spaces and lessons', () => {
  it('publish a space only under a published parent in the same collection', async () => {
    const { staff, reader, peer, rootId, spaceId, rootInput, sourceCollection, space, spacePath } = await learningFixture()
    const other = newId()
    expect((await space(other, 'PUT', { ...rootInput, parentId: other })).status).toBe(409)
    expect((await space(other, 'PUT', { ...rootInput, collectionId: sourceCollection, parentId: rootId })).status).toBe(409)
    await expectStatus(space(spaceId, 'PATCH', { action: 'publish', revision: 0 }), 204)
    expect((await call(spacePath, { cookie: reader.cookie })).status).toBe(404)
    await expectStatus(space(rootId, 'PATCH', { action: 'publish', revision: 0 }), 204)
    const { space: published } = await json(await call(spacePath, { cookie: reader.cookie }))
    expect(published.parentId).toBe(rootId)
    expect(published.materials.map((item: { text: string }) => item.text)).toEqual([sourceText, unlinkedText])
    expect((await json(await call(spacePath, { cookie: peer.cookie }))).space.materials).toEqual([])
    expect((await manage(staff.cookie, `/learning-spaces/${spaceId}`)).status).toBe(200)
  })

  it('publish lessons with materials of the reader\'s groups and track progress per learner', async () => {
    const fixture = await learningFixture()
    const { staff, reader, peer, lessonPath, lessonId, lessonInput } = fixture
    const lesson = (cookie: string) => call(lessonPath, { cookie })
    expect((await lesson((await signedIn('no-learning')).cookie)).status).toBe(403)
    expect((await manage(reader.cookie, `/lessons/${lessonId}`, 'PUT', lessonInput)).status).toBe(403)
    expect((await lesson(reader.cookie)).status).toBe(404)
    await fixture.publishAll()
    expect((await manage(staff.cookie, `/lessons/${lessonId}`, 'PATCH', { action: 'publish', revision: 0 })).status).toBe(409)

    const read = (await json(await lesson(reader.cookie))).lesson
    expect(read.materials.map((section: { text: string }) => section.text)).toEqual([sourceText])
    expect(read).toMatchObject({ practice: null, completed: false })
    expect((await json(await lesson(peer.cookie))).lesson.materials).toEqual([])
    await grant(reader.id, 'practice.view', 'practice.submit')
    expect((await json(await lesson(reader.cookie))).lesson.practice).toEqual({ slug: fixture.practice.resource, version: 1, title: 'Practice set' })

    const progress = (revision: number) => call(`${lessonPath}/progress`, { cookie: reader.cookie, method: 'PUT', body: { revision, completed: true } })
    await expectStatus(progress(0), 204)
    await expectStatus(progress(0), 204)
    expect((await progress(2)).status).toBe(409)
    expect((await json(await lesson(reader.cookie))).lesson.completed).toBe(true)
    expect((await json(await lesson(peer.cookie))).lesson.completed).toBe(false)
    const library = await json(await call(`${api}/learning`, { cookie: reader.cookie }))
    expect(library.collections.flatMap((collection: { lessons: object[] }) => collection.lessons)).toContainEqual(expect.objectContaining({ id: lessonId, completed: true }))
  })

  it('link a lesson to a practice set by slug and version', async () => {
    const { staff, practice, lessonId } = await learningFixture()
    const workspace = await json(await manage(staff.cookie, `/collections/${practice.collection}/learning`))
    expect(workspace.banks).toEqual([{ slug: practice.resource, version: 1, title: 'Practice set' }])
    const set = new URLSearchParams({ slug: practice.resource, version: '1' })
    expect((await json(await manage(staff.cookie, `/collections/${practice.collection}/learning/questions?${set}`))).questions)
      .toEqual(practice.questions.map(({ id, stem }) => ({ id, stem })))
    expect((await json(await manage(staff.cookie, `/lessons/${lessonId}`))).lesson.practice)
      .toEqual({ slug: practice.resource, version: 1, questionIds: [practice.questions[0]!.id] })
  })

  it('keep each learner\'s lesson canvas private and revision-guarded', async () => {
    const fixture = await learningFixture()
    await fixture.publishAll()
    const canvasPath = `${fixture.lessonPath}/canvas`
    expect((await json(await call(canvasPath, { cookie: fixture.reader.cookie }))).canvas).toEqual({ revision: null, items: [] })
    const initial = await readerCanvas(fixture)
    expect(initial.revision).toBe(0)
    expect(initial.items[0].text).toBe('My private notes')
    const note = { ...initial.items[0], id: newId(), text: 'Unselected canvas note' }
    const save = (body: object) => call(canvasPath, { cookie: fixture.reader.cookie, method: 'PUT', body })
    expect((await json(await save({ revision: 0, items: [...initial.items, note] }))).canvas.revision).toBe(1)
    expect((await save({ revision: null, items: [] })).status).toBe(409)
    expect((await save({ revision: 1, items: [note, note] })).status).toBe(400)
    expect((await save({ revision: 1, items: [{ ...note, kind: 'script' }] })).status).toBe(400)
    expect((await json(await call(canvasPath, { cookie: fixture.peer.cookie }))).canvas).toEqual({ revision: null, items: [] })
  })

  it('disappear with a withdrawn space or lesson', async () => {
    const fixture = await learningFixture()
    await fixture.publishAll()
    const { reader, rootId, lessonPath, spacePath, space, staff, lessonId } = fixture
    await expectStatus(space(rootId, 'PATCH', { action: 'withdraw', revision: 0 }), 204)
    for (const path of [spacePath, lessonPath, `${lessonPath}/canvas`]) expect((await call(path, { cookie: reader.cookie })).status).toBe(404)
    await expectStatus(space(rootId, 'PATCH', { action: 'publish', revision: 0 }), 204)
    expect((await call(lessonPath, { cookie: reader.cookie })).status).toBe(200)
    await expectStatus(manage(staff.cookie, `/lessons/${lessonId}`, 'PATCH', { action: 'withdraw', revision: 0 }), 204)
    expect((await call(lessonPath, { cookie: reader.cookie })).status).toBe(404)
  })

  it('show accounts with only personal learning just their own spaces', async () => {
    const fixture = await learningFixture()
    await fixture.publishAll()
    const personal = await signedIn('personal-only', { permissions: ['personal.use'] })
    const id = newId()
    expect((await call(`${api}/learning/personal/spaces/${id}`, { cookie: fixture.peer.cookie, method: 'PUT', body: { title: 'Denied' } })).status).toBe(403)
    expect((await call(`${api}/learning/personal/spaces/${id}`, { cookie: personal.cookie, method: 'PUT', body: { title: 'My notes' } })).status).toBe(200)
    const library = await json(await call(`${api}/learning`, { cookie: personal.cookie }))
    expect(library.collections).toEqual([])
    expect(library.personalSpaces.map((space: { id: string }) => space.id)).toEqual([id])
    expect((await call(fixture.lessonPath, { cookie: personal.cookie })).status).toBe(403)
  })
})

describe('learning sessions', () => {
  async function sessionFixture() {
    const fixture = await learningFixture()
    await fixture.publishAll()
    return { ...fixture, sessions: `${fixture.spacePath}/sessions` }
  }

  /** Runs the application route with a change to D1 state immediately before the first-turn write. */
  async function sendBeforeTurnBatch(chat: string, cookie: string, body: object, before: () => Promise<void>) {
    let recordingTurn = false
    const DB = {
      prepare(query: string) {
        if (query.includes('INSERT INTO learning_session_turns')) recordingTurn = true
        return env.DB.prepare(query)
      },
      async batch(statements: D1PreparedStatement[]) {
        if (recordingTurn) {
          recordingTurn = false
          await before()
        }
        return env.DB.batch(statements)
      },
    } as D1Database
    const ctx = createExecutionContext()
    const response = await app.fetch(new Request(`${env.APP_ORIGIN}${chat}/turns`, {
      method: 'POST',
      headers: { Origin: env.APP_ORIGIN, Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }), { ...env, DB }, ctx)
    const result = response.headers.get('Content-Type')?.startsWith('text/event-stream') ? await settledTutorReply(response) : response
    await waitOnExecutionContext(ctx)
    return result
  }

  it('belong to one account, reopen after sign-in and accept one turn per revision', async () => {
    const { reader, peer, sessions, curated, rootId } = await sessionFixture()
    const [first, second] = [`${sessions}/${newId()}`, `${sessions}/${newId()}`]
    expect((await sendTurn(first, (await signedIn('no-explain', { permissions: ['learning.view'] })).cookie, 'Question')).status).toBe(403)
    const selected = { curatedSources: [curated] }
    // A first question that fails leaves no chat behind.
    modelProvider.script(request => userInput(request).question === 'Fails before a reply' ? new Response(null, { status: 503 }) : undefined)
    expect((await sendTurn(first, reader.cookie, 'Fails before a reply', selected)).status).toBe(502)
    expect((await call(first, { cookie: reader.cookie })).status).toBe(404)
    expect((await sendTurn(first, reader.cookie, 'No chat details', { ...selected, session: undefined, previous: 1 })).status).toBe(404)
    const created = await json(await sendTurn(first, reader.cookie, 'Ratios in the first study session\nwith a second line', selected))
    expect(created.page).toMatchObject({ session: { title: 'Ratios in the first study session', goal: '' }, turns: [created.turn], selection: selected })
    await json(await sendTurn(second, reader.cookie, 'A separate self-check', selected))
    expect(historyTurns(modelProvider.lastChat().body)).toEqual([])
    // The first question names the session; later questions keep that title.
    const titles = async () => Object.fromEntries((await json(await call(sessions, { cookie: reader.cookie }))).sessions
      .map((session: { id: string; title: string }) => [session.id, session.title]))
    expect(await titles()).toEqual({ [first.split('/').at(-1)!]: 'Ratios in the first study session', [second.split('/').at(-1)!]: 'A separate self-check' })

    const resumed = await signedIn('lesson-reader')
    expect(new Set((await json(await call(sessions, { cookie: resumed.cookie }))).sessions.map((session: { id: string }) => session.id)))
      .toEqual(new Set([first, second].map(path => path.split('/').at(-1))))
    expect((await call(first, { cookie: peer.cookie })).status).toBe(404)
    const history = await json(await call(first, { cookie: resumed.cookie }))
    expect(history.turns.map((turn: { question: string }) => turn.question)).toEqual(['Ratios in the first study session\nwith a second line'])
    expect(history.selection.curatedSources).toEqual([curated])

    const competing = await Promise.all([
      sendTurn(first, reader.cookie, 'First tab follows up', { ...selected, previous: 1 }),
      sendTurn(first, resumed.cookie, 'Second tab follows up', { ...selected, previous: 1 }),
    ])
    expect(competing.map(response => response.status).sort()).toEqual([200, 409])
    expect((await json(await call(first, { cookie: resumed.cookie }))).turns.map((turn: { index: number }) => turn.index)).toEqual([1, 2])
    expect((await json(await call(second, { cookie: resumed.cookie }))).turns.map((turn: { question: string }) => turn.question)).toEqual(['A separate self-check'])
    expect((await call(first, { cookie: peer.cookie, method: 'DELETE' })).status).toBe(404)
    await expectStatus(call(first, { cookie: resumed.cookie, method: 'DELETE' }), 204)
    expect((await call(first, { cookie: resumed.cookie })).status).toBe(404)

    const rootSession = `${api}/learning/spaces/${rootId}/sessions/${newId()}`
    expect((await json(await sendTurn(rootSession, reader.cookie, 'How should I start studying?'))).turn.reply.citations).toBeUndefined()
  })

  it('start with the sources their first question can use and appear on the learning home once titled', async () => {
    const { staff, reader, peer, sessions, curated, rootId, spaceId, lessonId } = await sessionFixture()
    const lessonChat = `${sessions}/${newId()}`
    const recent = async (cookie: string) => (await json(await call(`${api}/learning`, { cookie }))).recentSessions
      .map((session: { kind: string; spaceTitle: string; anchorTitle: string | null }) => [session.kind, session.spaceTitle, session.anchorTitle])
    expect(await recent(reader.cookie)).toEqual([])
    // A first question without a selection uses every source the chat can use.
    const { page: created } = await json(await sendTurn(lessonChat, reader.cookie, 'Explain the winding method',
      { curatedSources: undefined, privateSources: undefined, session: { lessonId } }))
    expect(created).toMatchObject({ session: { spaceId, lessonId, title: 'Explain the winding method' }, contextAvailable: true, selection: { curatedSources: [curated] } })
    expect(created.sources.map((source: { key: string }) => source.key)).toEqual([curated])
    expect(created.turns[0].reply.citations[0].locator).toBe('Page 2')
    const courseChat = `${api}/learning/spaces/${rootId}/sessions/${newId()}`
    await json(await sendTurn(courseChat, reader.cookie, 'What does this course cover?'))
    expect(await recent(reader.cookie)).toEqual([['guided', 'Foundations', null], ['guided', 'Topic', 'Study and practise']])
    expect(await recent(peer.cookie)).toEqual([])

    // A course lists its topics' sessions; a topic lists only its own.
    const listed = async (path: string) => (await json(await call(path, { cookie: reader.cookie }))).sessions
      .map((session: { spaceId: string }) => session.spaceId)
    expect(await listed(`${api}/learning/spaces/${rootId}/sessions`)).toEqual([rootId, spaceId])
    expect(await listed(sessions)).toEqual([spaceId])
    expect(await listed(`${api}/learning/spaces/${rootId}/sessions?anchor=${lessonId}`)).toEqual([spaceId])

    await expectStatus(manage(staff.cookie, `/lessons/${lessonId}`, 'PATCH', { action: 'withdraw', revision: 0 }), 204)
    expect(await recent(reader.cookie)).toEqual([['guided', 'Foundations', null]])
  })

  it('ground replies in the selected sources the reader can access', async () => {
    const fixture = await sessionFixture()
    const { reader, peer, sessions, curated } = fixture
    await readerCanvas(fixture)
    const topic = `${sessions}/${newId()}`
    const reply = (await json(await sendTurn(topic, reader.cookie, 'Key concepts', { curatedSources: [curated] }))).turn.reply
    expect(reply.citations[0].locator).toBe('Page 2')
    expect((await call(reply.citations[0].href, { cookie: reader.cookie })).status).toBe(200)
    expect((await call(reply.citations[0].href, { cookie: peer.cookie })).status).toBe(404)
    const { body } = modelProvider.lastChat()
    expect(systemPrompt(body)).toMatch(/- key-concepts: /)
    expect(JSON.stringify(body.messages)).toMatch(/guidedsourcexyz/)
    expect(JSON.stringify(body.messages)).not.toMatch(/Unlinked material|My private notes/)
    expect((await sendTurn(topic, peer.cookie, 'Key concepts', { curatedSources: [curated], previous: 1 })).status).toBe(404)
  })

  it('validate tutor drawings and save them to the lesson canvas on request', async () => {
    const fixture = await sessionFixture()
    const { reader, peer, sessions, curated, lessonId, lessonPath } = fixture
    const initial = await readerCanvas(fixture)
    const session = `${sessions}/${newId()}`
    scriptCanvasDrawing()
    const selection = { curatedSources: [curated], items: [initial.items[0].id] }
    const answer = (await json(await sendTurn(session, reader.cookie, 'What does the reference say?', { ...selection, session: { lessonId } }))).turn.reply
    expect(answer.canvas).toEqual({ note: `${boardNotePrefix}What does the reference say?`, shapes: [], updates: [] })
    const diagram = (await json(await sendTurn(session, reader.cookie, 'Draw the winding', { ...selection, previous: 1 }))).turn.reply
    expect(diagram.canvas.shapes).toEqual([expect.objectContaining({ text: 'Primary winding' })])
    // The edit of an item that was not selected is rejected.
    expect(diagram.canvas.updates.map((item: { id: string }) => item.id)).toEqual([initial.items[0].id])
    expect(diagram.canvas.note).toBe(proposedNote)
    expect(diagram.explanation).toBe('The annotated diagram uses the reference [1].')
    const run = await env.DB.prepare('SELECT trace FROM tutor_runs WHERE user_id = ? ORDER BY started_at DESC').bind(reader.id).first<string>('trace')
    expect(JSON.parse(run!).toolCalls).toEqual([expect.objectContaining({ name: 'add_items', ok: true }),
      expect.objectContaining({ name: 'update_items', ok: true }), expect.objectContaining({ name: 'update_items', ok: false })])
    expect(userInput(modelProvider.lastChat().body).selectedCanvasItems.map((item: { text: string }) => item.text)).toEqual(['My private notes'])
    expect((await json(await call(`${lessonPath}/canvas`, { cookie: reader.cookie }))).canvas.items[0].text).toBe('My private notes')

    const drawing = `${lessonPath}/canvas/tutor/${diagram.canvasOutputId}/drawing`
    const saved = (await json(await call(drawing, { cookie: reader.cookie, method: 'PUT', body: { revision: 0} }))).canvas
    expect(saved.revision).toBe(1)
    expect(saved.items[0].text).toBe('My private notes')
    const winding = saved.tutorItems.find((entry: { item: { text: string } }) => entry.item.text === 'Primary winding').item
    const edited = await json(await call(drawing, { cookie: reader.cookie, method: 'PATCH', body: { revision: 1, item: { ...winding, text: 'My winding label' } } }))
    expect(edited.canvas.tutorItems).toContainEqual(expect.objectContaining({ item: expect.objectContaining({ text: 'My winding label' }) }))
    const pinned = (await json(await call(`${lessonPath}/canvas/tutor/${diagram.canvasOutputId}/note`, { cookie: reader.cookie, method: 'PUT', body: { revision: 2, x: 400, y: 20 } }))).canvas
    expect(pinned.tutorItems).toContainEqual({ outputId: diagram.canvasOutputId, action: 'note', item: expect.objectContaining({ kind: 'note', text: proposedNote, ...canvasSizes.note }) })

    // With nothing selected, the tutor can still draw; it cannot edit items.
    const unselected = (await json(await sendTurn(session, reader.cookie, 'Draw the winding', { curatedSources: [curated], items: [], previous: 2 }))).turn
    expect(unselected.reply.canvas.shapes).toEqual([expect.objectContaining({ text: 'Primary winding' })])
    expect(unselected.reply.canvas.updates).toEqual([])
    expect(unselected.objects).toEqual([])
    expect(modelProvider.lastChat().body.tools!.map(tool => tool.function.name)).toContain('add_items')
    expect((await sendTurn(session, peer.cookie, 'Draw the winding', { previous: 3 })).status).toBe(404)
  })

  it('follow the published teaching guide and start a fresh context when it changes', async () => {
    const { staff, reader, sessions, curated, lessonId, practice } = await sessionFixture()
    const guide = (method: string, body: object) => manage(staff.cookie, `/collections/${practice.collection}/tutor-guide`, method, body)
    await json(await manage(staff.cookie, `/collections/${practice.collection}/tutor-guide/preview`, 'POST', { instructions: 'Preview test only.', question: 'How should I approach the problem?', locale: 'en' }))
    await expectStatus(guide('PUT', { revision: null, instructions: 'Demonstrate the reviewed learning method.' }), 204)
    await expectStatus(guide('PATCH', { revision: 0, action: 'publish' }), 204)
    await expectStatus(guide('PUT', { revision: 0, instructions: 'Unpublished guide.' }), 204)

    const session = `${sessions}/${newId()}`
    await json(await sendTurn(session, reader.cookie, 'What should I study?', { curatedSources: [curated], session: { lessonId } }))
    const { body } = modelProvider.lastChat()
    expect(systemPrompt(body)).toMatch(/Demonstrate the reviewed learning method/)
    expect(systemPrompt(body)).not.toMatch(/Unpublished guide/)
    expect(userInput(body)).not.toHaveProperty('answer')

    await expectStatus(guide('PATCH', { revision: 1, action: 'publish' }), 204)
    expect((await json(await call(session, { cookie: reader.cookie }))).turns[0].reply).toBeNull()
    await json(await sendTurn(session, reader.cookie, 'What should I study?', { curatedSources: [curated], previous: 1 }))
    expect(historyTurns(modelProvider.lastChat().body)).toEqual([])
    expect(systemPrompt(modelProvider.lastChat().body)).toMatch(/<teaching_guide>[^]*Unpublished guide[^]*<\/teaching_guide>/)
  })

  it('stream replies, and record a reply the learner disconnected from so a retry replays it', async () => {
    const { reader, sessions, curated, lessonId } = await sessionFixture()
    const chat = `${sessions}/${newId()}`
    const streamTurn = (url: string, question: string, submissionId: string) => env.SITE.fetch(new Request(`${env.APP_ORIGIN}${url}/turns`, {
      method: 'POST',
      body: JSON.stringify({ question, locale: 'en', previous: 0, submissionId, curatedSources: [curated], privateSources: [], session: { goal: '', lessonId } }),
      headers: { Origin: env.APP_ORIGIN, Cookie: reader.cookie, 'Content-Type': 'application/json', Accept: 'text/event-stream' },
    }))
    let release!: () => void
    const released = new Promise<void>(resolve => { release = resolve })
    modelProvider.script(async request => {
      const { question } = userInput(request)
      if (question !== 'Add two and two' && question !== 'Check the arithmetic') return undefined
      if (!toolResults(request.messages).size) return { content: 'Let me check.', tool_calls: [toolCall('math', 'calculate', { operation: 'add', left: 2, right: 2 })] }
      if (question === 'Check the arithmetic') await released
      return { content: 'It is 4.' }
    })

    // Text that preceded a tool call is withdrawn with a reset event before the answer streams.
    const streamed = await streamTurn(chat, 'Add two and two', newId())
    const events = (await streamed.text()).trim().split('\n\n').map(block => ({
      event: block.match(/^event: (.+)$/m)![1], data: JSON.parse(block.match(/^data: (.+)$/m)![1]!),
    }))
    expect(events.map(({ event }) => event)).toEqual(['text', 'reset', 'text', 'reply'])
    expect(events[2]!.data.delta).toBe('It is 4.')
    expect(events[3]!.data.turn.reply.explanation).toBe('It is 4.')
    expect(events[3]!.data.page.session.title).toBe('Add two and two')

    const other = `${sessions}/${newId()}`
    const submissionId = newId()
    const response = await streamTurn(other, 'Check the arithmetic', submissionId)
    expect(response.status).toBe(200)
    const stream = response.body!.getReader()
    await stream.read()
    await stream.cancel()
    release()
    let recorded: { turns: { reply: { explanation: string } }[] } | undefined
    for (let attempt = 0; attempt < 100 && !recorded; attempt++) {
      await new Promise(resolve => setTimeout(resolve, 20))
      const page = await call(other, { cookie: reader.cookie })
      if (page.status === 200) recorded = await page.json()
    }
    expect(recorded!.turns[0]!.reply.explanation).toBe('It is 4.')
    const calls = modelProvider.calls.length
    const replayed = await json(await sendTurn(other, reader.cookie, 'Check the arithmetic', { submissionId, curatedSources: [curated], session: { lessonId } }))
    expect(replayed.turn).toEqual(recorded!.turns[0])
    expect(replayed.page.session.title).toBe('Check the arithmetic')
    expect(modelProvider.calls).toHaveLength(calls)
  })

  it('returns the same first-turn page to a duplicate submission that was already in flight', async () => {
    const { reader, sessions, curated, lessonId } = await sessionFixture()
    const id = newId()
    const chat = `${sessions}/${id}`
    const question = 'Why does the winding method work?'
    const submission = { question, locale: 'en', previous: 0, submissionId: newId(), curatedSources: [curated],
      privateSources: [], session: { goal: 'Review windings', lessonId } }
    let saved: Awaited<ReturnType<typeof json>>
    const duplicate = await sendBeforeTurnBatch(chat, reader.cookie, submission, async () => {
      saved = await json(await sendTurn(chat, reader.cookie, question, submission))
    })
    expect(saved.page).toMatchObject({ session: { id, lessonId, goal: 'Review windings', title: question }, turns: [saved.turn] })
    expect(await json(duplicate)).toEqual(saved)
    expect(modelProvider.calls.filter(entry => entry.body && userInput(entry.body).question === question)).toHaveLength(2)
    const changed = await sendTurn(chat, reader.cookie, question, { ...submission, session: { lessonId, goal: 'Another goal' } })
    expect(await json(changed, 409)).toEqual({ error: 'conversation_changed' })
    const turns = await env.DB.prepare('SELECT turn_index FROM learning_session_turns WHERE session_id = ?').bind(id).all()
    expect(turns.results).toEqual([{ turn_index: 1 }])
  })

  it('leaves no session when the teaching revision changes just before the first-turn batch', async () => {
    const { reader, sessions, curated, lessonId } = await sessionFixture()
    const id = newId()
    const response = await sendBeforeTurnBatch(`${sessions}/${id}`, reader.cookie, {
      question: 'How should I wind it?', locale: 'en', previous: 0, submissionId: newId(), curatedSources: [curated], session: { goal: '', lessonId },
    }, async () => {
      await sql('UPDATE learning_lessons SET revision = 1, published_revision = 1 WHERE id = ?', lessonId)
    })
    expect(await json(response, 409)).toEqual({ error: 'conversation_changed' })
    expect(await env.DB.prepare('SELECT 1 FROM learning_sessions WHERE id = ?').bind(id).first()).toBeNull()
    expect(await env.DB.prepare('SELECT 1 FROM learning_session_turns WHERE session_id = ?').bind(id).first()).toBeNull()
  })

  it('withhold a reply whose source is withdrawn while the tutor answers', async () => {
    const { staff, reader, sessions, curated, lessonId, lessonPath, materialId } = await sessionFixture()
    const session = `${sessions}/${newId()}`
    const { citations } = (await json(await sendTurn(session, reader.cookie, 'What should I study?', { curatedSources: [curated], session: { lessonId } }))).turn.reply
    modelProvider.script(async () => {
      await manage(staff.cookie, `/materials/${materialId}`, 'PATCH', { revision: 0, action: 'withdraw' })
      return undefined
    })
    expect((await sendTurn(session, reader.cookie, 'What should I study?', { curatedSources: [curated], previous: 1 })).status).toBe(409)
    expect((await call(citations[0].href, { cookie: reader.cookie })).status).toBe(404)
    expect((await json(await call(lessonPath, { cookie: reader.cookie }))).lesson.materials).toEqual([])
  })

  it('let the practice tutor cite the material its lesson links to the question', async () => {
    const { staff, reader, practice, readers, materialId } = await sessionFixture()
    const learner = await signedIn('alice', { permissions: ['practice.view', 'practice.submit', 'practice.explain'] })
    await sql('INSERT INTO group_members (group_id, user_id) VALUES (?, ?)', readers, learner.id)
    const guide = (method: string, body: object) => manage(staff.cookie, `/collections/${practice.collection}/tutor-guide`, method, body)
    await expectStatus(guide('PUT', { revision: null, instructions: 'Demonstrate the reviewed learning method.' }), 204)
    await expectStatus(guide('PATCH', { revision: 0, action: 'publish' }), 204)
    const { path } = await startAttempt(learner.cookie, { slug: practice.resource, version: 1 })
    await json(await command(learner.cookie, path, 0, { type: 'answer', questionId: practice.questions[0]!.id, option: 'B' }))
    const reply = await json(await explainPractice(learner.cookie, path, practice.questions[0]!.id))
    const citation = reply.citations[0]
    expect(citation.locator).toBe('Page 2')
    expect((await call(citation.href, { cookie: learner.cookie })).status).toBe(200)
    expect((await call(citation.href, { cookie: reader.cookie })).status).toBe(404)
    expect((await call(`${api}/tools/materials/${materialId}/0/0`, { cookie: learner.cookie })).status).toBe(404)
    const { body } = modelProvider.lastChat()
    expect(systemPrompt(body)).toMatch(/Demonstrate the reviewed learning method/)
    const input = userInput(body)
    expect(input).toMatchObject({ answer: expect.any(String), selected: 'B' })
    expect(input.studyMaterials[0].text).toBe(sourceText)
    expect(input).not.toHaveProperty('lessonText')
  })
})

describe('lesson media', () => {
  it('follows publication, serves verified range reads and grounds spoken or typed questions', async () => {
    const fixture = await learningFixture()
    const { staff, reader, peer, readers, rootInput, lessonInput, sourceCollection, space } = fixture
    const mediaSpace = newId()
    const mediaLesson = newId()
    const draft = `/lessons/${mediaLesson}`
    const readPath = `${api}/learning/lessons/${mediaLesson}`
    const recording = new TextEncoder().encode('\u0000\u0000\u0000\u0014ftypisom-fixture')
    const send = (cookie: string, revision: number, file: Uint8Array = recording) =>
      upload(`${api}/manager${draft}/media?revision=${revision}&duration=40000`, cookie, 'video/mp4', file, 'PUT')
    const publish = (revision: number, action = 'publish') => manage(staff.cookie, draft, 'PATCH', { action, revision })
    const watcher = await signedIn('media-watch-only', { permissions: ['learning.view'] })
    await sql('INSERT INTO group_members (group_id, user_id) VALUES (?, ?)', readers, watcher.id)
    await expectStatus(space(mediaSpace, 'PUT', { ...rootInput, collectionId: sourceCollection }), 204)
    await expectStatus(space(mediaSpace, 'PATCH', { action: 'publish', revision: 0 }), 204)
    const mediaInput = { ...lessonInput, collectionId: sourceCollection, spaceId: mediaSpace, references: [], practice: null, media: null }
    await expectStatus(manage(staff.cookie, draft, 'PUT', mediaInput), 204)
    expect((await send(reader.cookie, 0)).status).toBe(403)
    expect((await send(staff.cookie, 0, new TextEncoder().encode('fake mp4 file'))).status).toBe(400)
    const { media } = await json(await send(staff.cookie, 0), 201)
    const draftFile = `${api}/manager${draft}/media/${media.id}`
    const playable = (revision: number) => `${readPath}/media/${media.id}?revision=${revision}`
    expect((await send(staff.cookie, 0)).status).toBe(409)
    expect(await streamStatus(call(draftFile, { cookie: staff.cookie }))).toBe(200)
    expect(await streamStatus(call(draftFile, { cookie: watcher.cookie }))).toBe(403)
    expect(await streamStatus(call(playable(1), { cookie: watcher.cookie }))).toBe(404)
    expect((await publish(1)).status).toBe(409)

    const cues = [
      { startMs: 0, endMs: 3000, text: 'The primary winding is on the left.', chapter: 'Windings' },
      { startMs: 21_000, endMs: 24_000, text: 'A one-to-ten turns ratio reduces the secondary voltage to one tenth.' },
    ]
    expect((await manage(staff.cookie, draft, 'PUT', { ...mediaInput, revision: 1, media: { ...media, id: newId(), cues } })).status).toBe(409)
    await expectStatus(manage(staff.cookie, draft, 'PUT', { ...mediaInput, revision: 1, media: { ...media, cues } }), 204)
    await expectStatus(publish(2), 204)
    expect(await streamStatus(call(playable(2)))).toBe(401)
    expect(await streamStatus(call(playable(2), { cookie: peer.cookie }))).toBe(404)
    expect((await json(await call(readPath, { cookie: watcher.cookie }))).lesson.media).toEqual({ ...media, cues })
    const part = await call(playable(2), { cookie: watcher.cookie, headers: { Range: 'bytes=4-7' } })
    expect(part.status).toBe(206)
    expect(Object.fromEntries(['Content-Type', 'Content-Range', 'Cache-Control'].map(name => [name, part.headers.get(name)])))
      .toEqual({ 'Content-Type': 'video/mp4', 'Content-Range': `bytes 4-7/${recording.byteLength}`, 'Cache-Control': 'no-store' })
    expect(new TextDecoder().decode(await part.arrayBuffer())).toBe('ftyp')
    expect(await streamStatus(call(playable(2), { cookie: watcher.cookie, method: 'HEAD' }))).toBe(200)

    const speech = `${readPath}/transcribe?locale=en`
    expect((await upload(speech, watcher.cookie, 'audio/wav', recordedQuestion)).status).toBe(403)
    expect((await upload(speech, peer.cookie, 'audio/wav', recordedQuestion)).status).toBe(404)
    expect((await upload(speech, reader.cookie, 'audio/wav', new Uint8Array(100))).status).toBe(400)
    expect(await json(await upload(speech, reader.cookie, 'audio/wav', recordedQuestion))).toEqual({ text: transcript })
    expect(fishAudioDouble.calls.at(-1)).toMatchObject({ path: 'asr', model: 'transcribe-2-pro', body: { language: 'en', ignoreTimestamps: 'true' } })

    const moment = { id: media.id, revision: 2, timeMs: 22_000 }
    const session = `${api}/learning/spaces/${mediaSpace}/sessions/${newId()}`
    const mediaChat = { session: { lessonId: mediaLesson } }
    expect((await sendTurn(session, reader.cookie, transcript, { ...mediaChat, media: { ...moment, revision: 1 } })).status).toBe(409)
    const reply = (await json(await sendTurn(session, reader.cookie, transcript, { ...mediaChat, media: moment, image: tutorImage }))).turn.reply
    expect(reply.citations[0].media).toEqual({ ...moment, timeMs: 21_000 })
    expect(reply.citations[0].href).toMatch(/&at=21000$/)
    const parts = contentParts(modelProvider.lastChat().body) as { type: string; text: string }[]
    expect(parts.at(-1)).toEqual({ type: 'image_url', image_url: { url: tutorImage } })
    const input = userInput(modelProvider.lastChat().body)
    expect(input.playbackTimeMs).toBe(22_000)
    expect(input.studyMaterials).toEqual([expect.objectContaining({ kind: 'lesson_media', text: cues[1]!.text })])

    fishAudioDouble.duringNextRequest(() => sql('DELETE FROM group_members WHERE group_id = ? AND user_id = ?', readers, reader.id))
    expect((await upload(speech, reader.cookie, 'audio/wav', recordedQuestion)).status).toBe(404)
    await sql('INSERT INTO group_members (group_id, user_id) VALUES (?, ?)', readers, reader.id)

    await expectStatus(manage(staff.cookie, draft, 'PUT', { ...mediaInput, revision: 2, media: { ...media, cues } }), 204)
    expect(await streamStatus(call(playable(2), { cookie: watcher.cookie }))).toBe(200)
    await expectStatus(publish(3), 204)
    expect(await streamStatus(call(playable(2), { cookie: watcher.cookie }))).toBe(404)
    expect(await streamStatus(call(playable(3), { cookie: watcher.cookie }))).toBe(200)
    expect((await sendTurn(session, reader.cookie, transcript, { media: moment, previous: 1 })).status).toBe(409)
    await expectStatus(publish(3, 'withdraw'), 204)
    expect(await streamStatus(call(playable(3), { cookie: watcher.cookie }))).toBe(404)
  })
})

describe('personal learning', () => {
  async function personalFixture() {
    const fixture = await learningFixture()
    await fixture.publishAll()
    const { reader, peer } = fixture
    await grant(reader.id, 'personal.use')
    await grant(peer.id, 'personal.use')
    const spaceId = newId()
    const boardId = newId()
    const sourceId = newId()
    const mine = `${api}/learning/personal/spaces/${spaceId}`
    const my = (path: string, method?: string, body?: unknown) => call(path, { cookie: reader.cookie, method, body })
    await json(await my(mine, 'PUT', { title: 'My study space' }))
    await json(await my(`${mine}/canvases/${boardId}`, 'PUT', { title: 'Ratios' }))
    // Personal canvases hold the same items as lesson canvases; a lesson note is a valid template.
    const [template] = (await readerCanvas(fixture)).items
    return {
      ...fixture, mine, my, boardId, sourceId,
      note: (text: string) => ({ ...template, id: newId(), text }),
      board: `${api}/learning/personal/canvases/${boardId}`,
      privateSource: `${mine}/sources/${sourceId}`,
      transcript: `${mine}/sessions/${newId()}`,
    }
  }
  const privateText = 'Privateworkbookxyz describes the winding ratio.'

  it('keeps spaces, canvases and sources private to their owner and revision-guarded', async () => {
    const { reader, peer, staff, mine, my, board, privateSource, spaceId: topicId, note } = await personalFixture()
    await json(await my(mine, 'PUT', { title: 'My study space' }))
    expect((await json(await my(`${api}/learning`))).personalSpaces).toContainEqual(expect.objectContaining({ id: mine.split('/').at(-1) }))
    const secondBoard = `${api}/learning/personal/canvases/${newId()}`
    await json(await my(`${mine}/canvases/${secondBoard.split('/').at(-1)}`, 'PUT', { title: 'A second canvas' }))
    await json(await my(board, 'PATCH', { title: 'Ratios', goal: 'Understand the direction of a ratio', detailsRevision: 0 }))
    expect((await my(board, 'PATCH', { title: 'Stale title', goal: 'Stale', detailsRevision: 0 })).status).toBe(409)
    const items = [note('A learner-owned note')]
    await json(await my(board, 'PUT', { revision: 0, items }))
    expect((await my(board, 'PUT', { revision: 0, items: [] })).status).toBe(409)
    expect((await json(await my(secondBoard))).canvas.items).toEqual([])
    await expectStatus(my(privateSource, 'PUT', { title: 'My workbook', sections: [{ locator: 'Page 1', text: privateText }] }), 204)
    expect((await json(await my(privateSource))).source).toEqual({
      id: privateSource.split('/').at(-1), title: 'My workbook', sections: [{ locator: 'Page 1', text: privateText }],
    })
    await expectStatus(my(`${mine}/topics/${topicId}`, 'PUT'), 204)
    for (const path of [mine, board, secondBoard, privateSource]) expect((await call(path, { cookie: peer.cookie })).status).toBe(404)
    expect((await call(mine, { cookie: staff.cookie })).status).toBe(404)
    expect((await call(board, { cookie: peer.cookie, method: 'PUT', body: { revision: 1, items: [] } })).status).toBe(404)
    await sql("DELETE FROM account_permissions WHERE user_id = ? AND permission = 'personal.use'", reader.id)
    expect((await my(board)).status).toBe(403)
  })

  it('lets only the owner rename and delete a space or a canvas, removing what belongs to it', async () => {
    const { reader, peer, mine, my, board, boardId, privateSource, transcript } = await personalFixture()
    await grant(reader.id, 'personal.explain')
    await json(await my(mine, 'PUT', { title: 'My study space' }))
    await expectStatus(my(privateSource, 'PUT', { title: 'My workbook', sections: [{ locator: 'Page 1', text: privateText }] }), 204)
    expect((await call(mine, { cookie: peer.cookie, method: 'PATCH', body: { title: 'Taken over' } })).status).toBe(404)
    expect((await json(await my(mine, 'PATCH', { title: '  Renamed notebook  ' }))).space).toEqual({ id: mine.split('/').at(-1), title: 'Renamed notebook' })
    expect((await my(mine, 'PATCH', { title: '' })).status).toBe(400)

    await json(await sendTurn(transcript, reader.cookie, 'About this board', { items: [], session: { canvasId: boardId } }))
    expect((await call(board, { cookie: peer.cookie, method: 'DELETE' })).status).toBe(404)
    await expectStatus(my(board, 'DELETE'), 204)
    expect((await my(board)).status).toBe(404)
    expect((await my(board, 'DELETE')).status).toBe(404)
    // A chat about a deleted board stays in the space without its anchor.
    expect((await json(await my(transcript))).session.canvasId).toBeNull()

    expect((await call(mine, { cookie: peer.cookie, method: 'DELETE' })).status).toBe(404)
    await expectStatus(my(mine, 'DELETE'), 204)
    for (const path of [mine, privateSource, transcript]) expect((await my(path)).status).toBe(404)
    expect((await json(await my(`${api}/learning`))).personalSpaces).toEqual([])
    expect(await env.DB.prepare('SELECT COUNT(*) AS n FROM personal_learning_passages WHERE source_id = ?')
      .bind(privateSource.split('/').at(-1)).first()).toEqual({ n: 0 })
  })

  it('runs durable tutor conversations over the learner\'s own and linked sources', async () => {
    const { reader, peer, mine, my, board, boardId, privateSource, sourceId, transcript, spaceId: topicId, practice, curated, note } = await personalFixture()
    const [selectedNote, otherNote] = [note('A learner-owned note'), note('Never sent to the tutor')]
    await json(await my(board, 'PATCH', { title: 'Ratios', goal: 'Understand the direction of a ratio', detailsRevision: 0 }))
    await json(await my(board, 'PUT', { revision: 0, items: [selectedNote, otherNote] }))
    await expectStatus(my(privateSource, 'PUT', { title: 'My workbook', sections: [{ locator: 'Page 1', text: 'A different private page.' }, { locator: 'Page 4', text: privateText }] }), 204)
    const ask = (question: string, previous: number, fields: object = {}) => sendTurn(transcript, reader.cookie, question, { previous, items: [], ...fields })
    expect((await ask('Start from my goal', 0)).status).toBe(403)
    await grant(reader.id, 'personal.explain', 'practice.view', 'practice.submit')
    await expectStatus(my(`${mine}/topics/${topicId}`, 'PUT'), 204)
    const linked = (await json(await my(mine))).space
    expect(linked.topicIds).toEqual([topicId])
    expect(linked.practice[0].slug).toBe(practice.resource)

    const initial = { submissionId: newId(), image: tutorImage, session: { canvasId: boardId, goal: 'Understand the direction of a ratio' } }
    const first = await json(await ask('Start from my goal', 0, initial))
    expect(first.turn.reply.citations).toBeUndefined()
    expect(first.page.sources.filter((source: { private: boolean }) => !source.private)).toHaveLength(2)
    expect((await call(transcript, { cookie: peer.cookie })).status).toBe(404)
    expect(userInput(modelProvider.lastChat().body).goal).toBe('Understand the direction of a ratio')
    const parts = contentParts(modelProvider.lastChat().body) as { type: string; text: string }[]
    expect(parts.at(-1)).toEqual({ type: 'image_url', image_url: { url: tutorImage } })
    expect(await (await my(transcript)).text()).not.toMatch(/data:image/)
    const calls = modelProvider.calls.length
    expect((await json(await ask('Start from my goal', 0, initial))).turn.index).toBe(1)
    expect(modelProvider.calls).toHaveLength(calls)
    expect((await ask('Different message', 0, initial)).status).toBe(409)

    const second = (await json(await ask('Privateworkbookxyz', 1, { privateSources: [sourceId] }))).turn
    expect(second.reply.citations[0].locator).toBe('Page 4')
    expect(await (await my(second.reply.citations[0].href)).text()).toMatch(/Privateworkbookxyz/)
    expect((await call(second.reply.citations[0].href, { cookie: peer.cookie })).status).toBe(404)
    const pin = `${board}/tutor/${second.reply.canvasOutputId}/note`
    expect((await json(await my(pin, 'PUT', { revision: 1, x: 10, y: 20 }))).canvas.tutorItems[0].outputId).toBe(second.reply.canvasOutputId)
    expect((await my(pin, 'DELETE', { revision: 1 })).status).toBe(409)
    expect((await ask('Stale conversation', 1)).status).toBe(409)

    scriptCanvasDrawing()
    const third = (await json(await ask('Draw the winding', 2, { items: [selectedNote.id], privateSources: [sourceId], curatedSources: [curated] }))).turn
    expect(third.reply.canvas.updates[0].id).toBe(selectedNote.id)
    expect(third.objects).toEqual([selectedNote])
    const applied = await json(await my(`${board}/tutor/${third.reply.canvasOutputId}/drawing`, 'PUT', { revision: 2}))
    expect(applied.canvas.tutorItems).toContainEqual(expect.objectContaining({ item: expect.objectContaining({ id: selectedNote.id }) }))
    const context = userInput(modelProvider.lastChat().body)
    expect(historyTurns(modelProvider.lastChat().body).filter(turn => turn.role === 'user').at(-1)!.text).toBe('Privateworkbookxyz')
    expect(context.selectedCanvasItems.map((item: { id: string }) => item.id)).toEqual([selectedNote.id])
    expect(JSON.stringify(context)).not.toMatch(/Never sent to the tutor/)
    expect((await json(await my(`${transcript}?before=2`))).turns.map((turn: { index: number }) => turn.index)).toEqual([1])

    const resumed = await signedIn('lesson-reader')
    const reopened = await json(await call(transcript, { cookie: resumed.cookie }))
    expect(reopened.turns.at(-1)).toEqual(third)
    expect(reopened.selection.privateSources).toEqual([sourceId])
    const otherTranscript = `${mine}/sessions/${newId()}`
    await json(await sendTurn(otherTranscript, reader.cookie, 'Another chat', { items: [], session: { canvasId: boardId } }))
    expect((await json(await call(otherTranscript, { cookie: resumed.cookie }))).selection.privateSources).toEqual([])
    await expectStatus(my(otherTranscript, 'DELETE'), 204)
    expect((await my(otherTranscript)).status).toBe(404)
  })

  it('drops sources the learner can no longer use from conversations and canvases', async () => {
    const { reader, readers, my, board, boardId, privateSource, sourceId, transcript, mine, spaceId: topicId, curated, note } = await personalFixture()
    await grant(reader.id, 'personal.explain')
    const items = [note('A learner-owned note')]
    await json(await my(board, 'PUT', { revision: 0, items }))
    await expectStatus(my(privateSource, 'PUT', { title: 'My workbook', sections: [{ locator: 'Page 4', text: privateText }] }), 204)
    await expectStatus(my(`${mine}/topics/${topicId}`, 'PUT'), 204)
    const ask = (question: string, previous: number, fields: object = {}) => sendTurn(transcript, reader.cookie, question, { previous, items: [], ...fields })
    await json(await ask('Start from my goal', 0, { session: { canvasId: boardId } }))
    const privateTurn = (await json(await ask('Privateworkbookxyz', 1, { privateSources: [sourceId] }))).turn
    scriptCanvasDrawing()
    const drawn = (await json(await ask('Draw the winding', 2, { items: [items[0]!.id], privateSources: [sourceId], curatedSources: [curated] }))).turn
    await json(await my(`${board}/tutor/${drawn.reply.canvasOutputId}/drawing`, 'PUT', { revision: 1}))

    await sql('DELETE FROM group_members WHERE group_id = ? AND user_id = ?', readers, reader.id)
    expect((await json(await my(transcript))).sources.filter((source: { private: boolean }) => !source.private)).toEqual([])
    expect((await ask('Use the old edition', 3, { curatedSources: [curated] })).status).toBe(409)
    expect((await json(await my(transcript))).turns.at(-1).reply).toBeNull()
    const revoked = (await json(await my(board))).canvas
    expect(revoked.tutorItems ?? []).not.toContainEqual(expect.objectContaining({ outputId: drawn.reply.canvasOutputId }))
    expect(revoked.items).toEqual(items)
    await sql('INSERT INTO group_members (group_id, user_id) VALUES (?, ?)', readers, reader.id)

    await expectStatus(my(privateSource, 'DELETE'), 204)
    expect((await my(privateTurn.reply.citations[0].href)).status).toBe(404)
    expect(await env.DB.prepare('SELECT COUNT(*) AS count FROM personal_learning_passages WHERE source_id = ?').bind(sourceId).first('count')).toBe(0)
    await expectStatus(my(privateSource, 'PUT', { title: 'Replacement workbook', sections: [{ locator: 'Page 1', text: 'Different content.' }] }), 204)
    expect((await my(privateTurn.reply.citations[0].href)).status).toBe(404)
    const turns = (await json(await my(transcript))).turns
    expect(turns.map((turn: { reply: object | null }) => turn.reply !== null)).toEqual([true, false, false])
    await json(await ask('Can we continue?', 3))
    expect(JSON.stringify(modelProvider.lastChat().body.messages)).not.toMatch(/Privateworkbookxyz|Draw the winding/)
    expect((await json(await my(board))).canvas.items).toEqual(items)
  })

  it('exports the learner\'s own records page by page without tutor drawings', async () => {
    const { reader, peer, my, board, boardId, privateSource, transcript, note } = await personalFixture()
    await grant(reader.id, 'personal.explain')
    const items = [note('A learner-owned note')]
    await json(await my(board, 'PUT', { revision: 0, items }))
    await expectStatus(my(privateSource, 'PUT', { title: 'My workbook', sections: [{ locator: 'Page 1', text: 'Different content.' }] }), 204)
    scriptCanvasDrawing()
    await json(await sendTurn(transcript, reader.cookie, 'Draw the winding', { items: [], session: { canvasId: boardId } }))
    await sql("DELETE FROM account_permissions WHERE user_id = ? AND permission = 'personal.use'", reader.id)

    const first = await json(await my(`${api}/learning/export`))
    expect(first.accountId).toBe(reader.id)
    const records = [...first.records]
    for (let cursor = first.nextCursor; cursor;) {
      const page = await json(await my(`${api}/learning/export?cursor=${cursor}`))
      expect(page.nextCursor).not.toBe(cursor)
      records.push(...page.records)
      cursor = page.nextCursor
    }
    expect(records).toContainEqual(expect.objectContaining({ kind: 'canvas', id: boardId, items }))
    expect(records).toContainEqual(expect.objectContaining({ kind: 'source', sections: [expect.objectContaining({ text: 'Different content.' })] }))
    expect(records).toContainEqual(expect.objectContaining({ kind: 'session_question', question: 'Draw the winding' }))
    expect(JSON.stringify(records)).not.toContain('Primary winding')
    expect((await json(await call(`${api}/learning/export`, { cookie: peer.cookie }))).records).toEqual([])
  })

  it('transcribes spoken questions only on the owner\'s canvas', async () => {
    const { reader, peer, board } = await personalFixture()
    const speech = `${board}/transcribe?locale=en`
    expect((await upload(speech, peer.cookie, 'audio/wav', recordedQuestion)).status).toBe(403)
    await grant(peer.id, 'personal.explain')
    expect((await upload(speech, peer.cookie, 'audio/wav', recordedQuestion)).status).toBe(404)
    await grant(reader.id, 'personal.explain')
    expect(await json(await upload(speech, reader.cookie, 'audio/wav', recordedQuestion))).toEqual({ text: transcript })
  })
})
