import { simpleDeck } from './helpers/decks'
import { seedModelProfile } from './helpers/ai'
import { createExecutionContext, waitOnExecutionContext } from 'cloudflare:test'
import { env } from 'cloudflare:workers'
import { beforeEach, describe, expect, it } from 'vitest'
import app from '../src/app'
import { api, call, expectStatus, json, manage, settledTutorReply, streamStatus, upload } from './helpers/api'
import { historyTurns, systemPrompt, toolCall, toolResults, userInput } from './helpers/completion'
import { command, publishedPractice, signedIn, sql, grant, ids } from './helpers/fixtures'
import {
  type LearningFixture, author, learningFixture, proposedNote, recordedQuestion, scriptCanvasDrawing, sendTurn, sourceText, unlinkedText,
} from './helpers/learning'
import { canvasSizes, newId } from '@testready/shared'
import { boardNotePrefix, modelProvider } from './helpers/model-provider'
import { contentParts, explainPractice, tutorImage } from './helpers/tutor'
import { fishAudioDouble, transcript } from './helpers/fish-audio'

const texts = (rows: { text: string }[]) => rows.map(row => row.text)

/** Saves the reader's first layer over the lecture canvas with one note. */
async function readerCanvas(fixture: LearningFixture) {
  const note = { id: newId(), kind: 'note', x: 40, y: -240, width: 260, height: 200, text: 'My private notes', color: 'amber' }
  const body = { revision: null, items: [note] }
  return (await json(await call(`${fixture.lecturePath}/canvas`, { cookie: fixture.reader.cookie, method: 'PUT', body }))).canvas
}

beforeEach(() => seedModelProfile('openai/gpt-4o', 'openrouter'))

describe('learnings, modules and lectures', () => {
  it('show learners only what is published, and only to the collection\'s audience', async () => {
    const { staff, reader, peer, admit, author: staffAuthor, learningId, moduleId, lectureId, learningPath, lecturePath } = await learningFixture()
    const read = (path: string, cookie = reader.cookie) => call(path, { cookie })
    const overview = async (cookie = reader.cookie) => (await json(await read(learningPath, cookie))).learning
    expect((await read(learningPath, (await signedIn('no-learning')).cookie)).status).toBe(403)
    expect((await read(learningPath)).status).toBe(404)
    expect((await json(await read(`${api}/learning`))).learnings).toEqual([])

    await expectStatus(staffAuthor(`/learnings/${learningId}`, 'PATCH', { action: 'publish', revision: 0 }), 200)
    expect(await json(await staffAuthor(`/learnings/${learningId}`, 'PATCH', { action: 'publish', revision: 0 }), 409)).toEqual({ error: 'management_conflict' })
    expect(await overview()).toMatchObject({ id: learningId, title: 'Foundations', owned: false, canEdit: false, modules: [], lectures: [], attempts: [] })
    expect(texts((await overview()).sections)).toEqual([sourceText, unlinkedText])
    expect((await overview()).materials).toEqual([])
    // A learning reaches only its collection's audience, who can read every material it cites.
    expect((await read(learningPath, peer.cookie)).status).toBe(404)
    await admit(staff)
    expect((await overview(staff.cookie)).canEdit).toBe(true)

    await expectStatus(staffAuthor(`/modules/${moduleId}`, 'PATCH', { action: 'publish', revision: 0 }), 200)
    expect(await overview()).toMatchObject({ modules: [expect.objectContaining({ id: moduleId, description: 'The winding topic.' })], lectures: [] })
    expect((await read(lecturePath)).status).toBe(404)
    await expectStatus(staffAuthor(`/lectures/${lectureId}`, 'PATCH', { action: 'publish', revision: 2 }), 200)
    expect(ids((await overview()).lectures)).toEqual([lectureId])
    expect((await read(lecturePath)).status).toBe(200)

    // A withdrawn module hides its lectures and their boards; publishing it again restores them.
    await expectStatus(staffAuthor(`/modules/${moduleId}`, 'PATCH', { action: 'withdraw', revision: 0 }), 200)
    for (const path of [lecturePath, `${lecturePath}/canvas`]) expect((await read(path)).status).toBe(404)
    expect(await overview()).toMatchObject({ modules: [], lectures: [] })
    await expectStatus(staffAuthor(`/modules/${moduleId}`, 'PATCH', { action: 'publish', revision: 0 }), 200)
    expect((await read(lecturePath)).status).toBe(200)
    await expectStatus(staffAuthor(`/lectures/${lectureId}`, 'PATCH', { action: 'withdraw', revision: 2 }), 200)
    expect((await read(lecturePath)).status).toBe(404)
    expect(await json(await read(`${api}/learning`))).toMatchObject({ learnings: [expect.objectContaining({ id: learningId, owned: false })], collections: [] })
  })

  it('show a lecture with its materials and checkpoint, and track progress per learner', async () => {
    const fixture = await learningFixture()
    const { reader, peer, lecturePath, lectureId, learningId, moduleId, learningPath, practice, baseItem } = fixture
    await fixture.publishAll()
    await fixture.admit(peer)
    const lecture = async (cookie: string) => (await json(await call(lecturePath, { cookie }))).lecture
    // A lecture comes with the learner's layer over its canvas.
    const page = await json(await call(lecturePath, { cookie: reader.cookie }))
    expect(page.canvas).toEqual({ revision: null, items: [], base: [baseItem] })
    const read = page.lecture
    expect(read).toMatchObject({
      id: lectureId, learningId, moduleId, title: 'Study and practise', objectives: 'Explain the method.',
      revision: 2, practice: null, completed: false, links: [{ title: 'Video demonstration', url: 'https://example.test/video' }], media: null,
    })
    expect(read).not.toHaveProperty('learningTitle')
    expect(texts(read.sections)).toEqual([sourceText])
    await grant(reader.id, 'practice.view', 'practice.submit')
    expect((await lecture(reader.cookie)).practice).toEqual({ slug: practice.resource, version: 1, title: 'Practice set' })

    const progress = (revision: number) => call(`${lecturePath}/progress`, { cookie: reader.cookie, method: 'PUT', body: { revision, completed: true } })
    await expectStatus(progress(2), 204)
    await expectStatus(progress(2), 204)
    expect(await json(await progress(3), 409)).toEqual({ error: 'lecture_changed' })
    expect((await lecture(reader.cookie)).completed).toBe(true)
    expect((await lecture(peer.cookie)).completed).toBe(false)
    expect((await json(await call(learningPath, { cookie: reader.cookie }))).learning.lectures)
      .toEqual([expect.objectContaining({ id: lectureId, completed: true })])
  })

  it('link a lecture checkpoint to questions of a practice set in the learning\'s collection', async () => {
    const { staff, practice, author: staffAuthor, learningId, moduleId, lectureId, lectureDetails, baseItem } = await learningFixture()
    const { workspace } = await json(await staffAuthor(`/learnings/${learningId}`))
    expect(workspace).toMatchObject({
      can: { edit: true, plan: true, publish: true, previewGuide: true },
      learning: { id: learningId, owned: false, title: 'Foundations', revision: 0, publishedRevision: null, removable: true },
      modules: [{ id: moduleId, learningId, title: 'Topic', revision: 0, publishedRevision: null, removable: true }],
      lectures: [{ id: lectureId, learningId, moduleId, title: 'Study and practise', revision: 2, publishedRevision: null, removable: true }], guide: null,
    })
    expect(workspace.banks).toEqual([{ slug: practice.resource, version: 1, title: 'Practice set' }])
    const set = new URLSearchParams({ slug: practice.resource, version: '1' })
    expect((await json(await staffAuthor(`/learnings/${learningId}/questions?${set}`))).questions)
      .toEqual(practice.questions.map(({ id, stem }) => ({ id, stem })))
    expect((await json(await staffAuthor(`/lectures/${lectureId}`))).lecture)
      .toMatchObject({ practice: { slug: practice.resource, version: 1, questionIds: [practice.questions[0]!.id] }, items: [baseItem] })

    // A checkpoint must use questions of a release of a practice set in the learning's own collection.
    const other = await publishedPractice(staff.cookie, practice.questions, { title: 'Elsewhere' })
    for (const checkpoint of [
      { slug: practice.resource, version: 1, questionIds: [newId()] },
      { slug: practice.resource, version: 2, questionIds: [practice.questions[0]!.id] },
      { slug: other.resource, version: 1, questionIds: [practice.questions[0]!.id] },
    ]) {
      expect(await json(await staffAuthor(`/lectures/${lectureId}`, 'PUT', { ...lectureDetails, revision: 2, practice: checkpoint }), 409))
        .toEqual({ error: 'learning_sources_changed' })
    }
    expect((await json(await staffAuthor(`/lectures/${lectureId}`, 'PUT', { ...lectureDetails, revision: 2, practice: null }))).lecture.revision).toBe(3)
    // A save keeps the lecture canvas, which only the canvas route changes.
    expect((await json(await staffAuthor(`/lectures/${lectureId}`))).lecture.items).toEqual([baseItem])
  })

  it('keep each learner\'s layer over the lecture canvas private and revision-guarded', async () => {
    const fixture = await learningFixture()
    const { reader, peer, lecturePath, lectureId, baseItem } = fixture
    await fixture.publishAll()
    await fixture.admit(peer)
    const canvasPath = `${lecturePath}/canvas`
    expect((await json(await call(canvasPath, { cookie: reader.cookie }))).canvas).toEqual({ revision: null, items: [], base: [baseItem] })
    const initial = await readerCanvas(fixture)
    expect(initial).toEqual({ revision: 0, items: [expect.objectContaining({ text: 'My private notes' })], base: [baseItem] })
    const note = { ...initial.items[0], id: newId(), text: 'Unselected canvas note' }
    const save = (body: object) => call(canvasPath, { cookie: reader.cookie, method: 'PUT', body })
    expect((await json(await save({ revision: 0, items: [...initial.items, note] }))).canvas.revision).toBe(1)
    expect((await save({ revision: null, items: [] })).status).toBe(409)
    expect((await save({ revision: 1, items: [note, note] })).status).toBe(400)
    expect((await save({ revision: 1, items: [{ ...note, kind: 'script' }] })).status).toBe(400)
    expect((await json(await call(canvasPath, { cookie: peer.cookie }))).canvas).toEqual({ revision: null, items: [], base: [baseItem] })

    // A change to the lecture canvas reaches learners when it is published, under their own items.
    const revised = { ...baseItem, id: newId(), text: 'A revised lecture card' }
    expect((await json(await fixture.author(`/lectures/${lectureId}/canvas`, 'PUT', { revision: 2, items: [revised] }))).canvas.revision).toBe(3)
    expect((await json(await call(canvasPath, { cookie: reader.cookie }))).canvas.base).toEqual([baseItem])
    await expectStatus(fixture.author(`/lectures/${lectureId}`, 'PATCH', { action: 'publish', revision: 3 }), 200)
    expect((await json(await call(canvasPath, { cookie: reader.cookie }))).canvas).toEqual({ revision: 1, items: [...initial.items, note], base: [revised] })
  })
})

describe('learning sessions', () => {
  async function sessionFixture() {
    const fixture = await learningFixture()
    await fixture.publishAll()
    return fixture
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
    const { reader, peer, sessions, curated } = await sessionFixture()
    const [first, second] = [`${sessions}/${newId()}`, `${sessions}/${newId()}`]
    expect((await sendTurn(first, (await signedIn('no-explain', { permissions: ['learning.view'] })).cookie, 'Question')).status).toBe(403)
    const selected = { citedSections: [curated] }
    // A first question that fails leaves no chat behind.
    modelProvider.script(request => userInput(request).question === 'Fails before a reply' ? new Response(null, { status: 503 }) : undefined)
    expect((await sendTurn(first, reader.cookie, 'Fails before a reply', selected)).status).toBe(502)
    expect((await call(first, { cookie: reader.cookie })).status).toBe(404)
    expect((await sendTurn(first, reader.cookie, 'No chat details', { ...selected, session: undefined, previous: 1 })).status).toBe(404)
    const created = await json(await sendTurn(first, reader.cookie, 'Ratios in the first study session\nwith a second line', selected))
    expect(created.page).toMatchObject({ session: { title: 'Ratios in the first study session', goal: '', lectureId: null, boardId: null }, turns: [created.turn], selection: selected })
    await json(await sendTurn(second, reader.cookie, 'A separate self-check', selected))
    expect(historyTurns(modelProvider.lastChat().body)).toEqual([])
    // The first question names the session; later questions keep that title.
    const titles = async () => Object.fromEntries((await json(await call(sessions, { cookie: reader.cookie }))).sessions
      .map((session: { id: string; title: string }) => [session.id, session.title]))
    expect(await titles()).toEqual({ [first.split('/').at(-1)!]: 'Ratios in the first study session', [second.split('/').at(-1)!]: 'A separate self-check' })

    const resumed = await signedIn('learning-reader')
    expect(new Set((await json(await call(sessions, { cookie: resumed.cookie }))).sessions.map((session: { id: string }) => session.id)))
      .toEqual(new Set([first, second].map(path => path.split('/').at(-1))))
    expect((await call(first, { cookie: peer.cookie })).status).toBe(404)
    const history = await json(await call(first, { cookie: resumed.cookie }))
    expect(history.turns.map((turn: { question: string }) => turn.question)).toEqual(['Ratios in the first study session\nwith a second line'])
    expect(history.selection.citedSections).toEqual([curated])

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
  })

  it('start with the sources their first question can use and appear on the learning home once titled', async () => {
    const { staff, reader, peer, sessions, curated, learningId, lectureId, author: staffAuthor } = await sessionFixture()
    const lectureChat = `${sessions}/${newId()}`
    const recent = async (cookie: string) => (await json(await call(`${api}/learning`, { cookie }))).recentSessions
      .map((session: { learningTitle: string; anchorTitle: string | null }) => [session.learningTitle, session.anchorTitle])
    expect(await recent(reader.cookie)).toEqual([])
    // A first question without a selection uses every source the chat can use.
    const { page: created } = await json(await sendTurn(lectureChat, reader.cookie, 'Explain the winding method',
      { citedSections: undefined, ownMaterials: undefined, session: { lectureId } }))
    expect(created).toMatchObject({ session: { learningId, lectureId, boardId: null, title: 'Explain the winding method' }, contextAvailable: true, selection: { citedSections: [curated] } })
    expect(created.sources.map((source: { key: string }) => source.key)).toEqual([curated])
    expect(created.turns[0].reply.citations[0].locator).toBe('Page 2')
    expect(created.turns[0].reply.citations[0].href).toContain(`scope=learning&id=${learningId}&lecture=${lectureId}`)
    const learningChat = `${sessions}/${newId()}`
    const about = await json(await sendTurn(learningChat, reader.cookie, 'What does this learning cover?', { citedSections: undefined }))
    expect(about.page.sources.map((source: { locator: string }) => source.locator)).toEqual(['Page 2', 'Page 3'])
    expect(await recent(reader.cookie)).toEqual([['Foundations', null], ['Foundations', 'Study and practise']])
    expect(await recent(peer.cookie)).toEqual([])
    expect(await recent(staff.cookie)).toEqual([])

    // A learning lists all its chats; an anchor narrows them to one lecture.
    const listed = async (path: string) => (await json(await call(path, { cookie: reader.cookie }))).sessions.map((session: { id: string }) => session.id)
    expect(await listed(sessions)).toEqual([learningChat, lectureChat].map(path => path.split('/').at(-1)))
    expect(await listed(`${sessions}?anchor=${lectureId}`)).toEqual([lectureChat.split('/').at(-1)])

    await expectStatus(staffAuthor(`/lectures/${lectureId}`, 'PATCH', { action: 'withdraw', revision: 2 }), 200)
    expect(await recent(reader.cookie)).toEqual([['Foundations', null]])
  })

  it('ground replies in the selected sources the reader can access', async () => {
    const fixture = await sessionFixture()
    const { reader, peer, sessions, curated } = fixture
    await readerCanvas(fixture)
    const chat = `${sessions}/${newId()}`
    const reply = (await json(await sendTurn(chat, reader.cookie, 'Key concepts', { citedSections: [curated] }))).turn.reply
    expect(reply.citations[0].locator).toBe('Page 2')
    expect((await call(reply.citations[0].href, { cookie: reader.cookie })).status).toBe(200)
    expect((await call(reply.citations[0].href, { cookie: peer.cookie })).status).toBe(404)
    const { body } = modelProvider.lastChat()
    expect(systemPrompt(body)).toMatch(/- key-concepts: /)
    expect(systemPrompt(body)).toMatch(/studies the learning in the context/)
    expect(userInput(body)).toMatchObject({ learning: 'Foundations', description: 'Winding methods for the exam.' })
    expect(JSON.stringify(body.messages)).toMatch(/guidedsourcexyz/)
    expect(JSON.stringify(body.messages)).not.toMatch(/Unlinked material|My private notes/)
    expect((await sendTurn(chat, peer.cookie, 'Key concepts', { citedSections: [curated], previous: 1 })).status).toBe(404)
  })

  it('validate tutor drawings and keep them over the learner\'s items and the lecture canvas on request', async () => {
    const fixture = await sessionFixture()
    const { reader, peer, sessions, curated, lectureId, lecturePath, baseItem } = fixture
    const initial = await readerCanvas(fixture)
    const session = `${sessions}/${newId()}`
    scriptCanvasDrawing()
    const selection = { citedSections: [curated], items: [initial.items[0].id] }
    const answer = (await json(await sendTurn(session, reader.cookie, 'What does the reference say?', { ...selection, session: { lectureId } }))).turn.reply
    expect(answer.canvas).toEqual({ note: `${boardNotePrefix}What does the reference say?`, shapes: [], updates: [] })
    expect(systemPrompt(modelProvider.lastChat().body)).toMatch(/studies from the published lecture deck/)
    expect(userInput(modelProvider.lastChat().body)).toMatchObject({ lecture: 'Study and practise', objectives: 'Explain the method.' })
    const diagram = (await json(await sendTurn(session, reader.cookie, 'Draw the winding', { ...selection, previous: 1 }))).turn.reply
    expect(diagram.canvas.shapes).toEqual([expect.objectContaining({ text: 'Primary winding' })])
    // The edit of an item that was not selected is rejected.
    expect(diagram.canvas.updates.map((item: { id: string }) => item.id)).toEqual([initial.items[0].id])
    expect(diagram.canvas.note).toBe(proposedNote)
    expect(diagram.explanation).toBe('The annotated diagram uses the reference [1].')
    const run = await env.DB.prepare('SELECT kind, trace FROM tutor_runs WHERE user_id = ? ORDER BY started_at DESC').bind(reader.id).first<{ kind: string; trace: string }>()
    expect(run!.kind).toBe('learning')
    expect(JSON.parse(run!.trace).toolCalls).toEqual([expect.objectContaining({ name: 'add_items', ok: true }),
      expect.objectContaining({ name: 'update_items', ok: true }), expect.objectContaining({ name: 'update_items', ok: false })])
    expect(userInput(modelProvider.lastChat().body).selectedCanvasItems.map((item: { text: string }) => item.text)).toEqual(['My private notes'])
    expect((await json(await call(`${lecturePath}/canvas`, { cookie: reader.cookie }))).canvas.items[0].text).toBe('My private notes')

    const drawing = `${lecturePath}/canvas/tutor/${diagram.canvasOutputId}/drawing`
    const saved = (await json(await call(drawing, { cookie: reader.cookie, method: 'PUT', body: { revision: 0 } }))).canvas
    expect(saved).toMatchObject({ revision: 1, items: [expect.objectContaining({ text: 'My private notes' })], base: [baseItem] })
    const winding = saved.tutorItems.find((entry: { item: { text: string } }) => entry.item.text === 'Primary winding').item
    const edited = await json(await call(drawing, { cookie: reader.cookie, method: 'PATCH', body: { revision: 1, item: { ...winding, text: 'My winding label' } } }))
    expect(edited.canvas.tutorItems).toContainEqual(expect.objectContaining({ item: expect.objectContaining({ text: 'My winding label' }) }))
    const pinned = (await json(await call(`${lecturePath}/canvas/tutor/${diagram.canvasOutputId}/note`, { cookie: reader.cookie, method: 'PUT', body: { revision: 2, x: 400, y: 20 } }))).canvas
    expect(pinned.tutorItems).toContainEqual({ outputId: diagram.canvasOutputId, action: 'note', item: expect.objectContaining({ kind: 'note', text: proposedNote, ...canvasSizes.note }) })

    // A selected lecture card can be annotated too: the kept version shows over the published card, which stays as it is.
    const annotated = (await json(await sendTurn(session, reader.cookie, 'Draw the winding', { citedSections: [curated], items: [baseItem.id], previous: 2 }))).turn.reply
    expect(annotated.canvas.updates).toEqual([expect.objectContaining({ id: baseItem.id, text: 'Annotated study note' })])
    const over = (await json(await call(`${lecturePath}/canvas/tutor/${annotated.canvasOutputId}/drawing`, { cookie: reader.cookie, method: 'PUT', body: { revision: 3 } }))).canvas
    expect(over.tutorItems).toContainEqual(expect.objectContaining({ item: expect.objectContaining({ id: baseItem.id, text: 'Annotated study note' }) }))
    expect(over.base).toEqual([baseItem])

    // With nothing selected, the tutor can still draw; it cannot edit items.
    const unselected = (await json(await sendTurn(session, reader.cookie, 'Draw the winding', { citedSections: [curated], items: [], previous: 3 }))).turn
    expect(unselected.reply.canvas.shapes).toEqual([expect.objectContaining({ text: 'Primary winding' })])
    expect(unselected.reply.canvas.updates).toEqual([])
    expect(unselected.objects).toEqual([])
    expect(modelProvider.lastChat().body.tools!.map(tool => tool.function.name)).toContain('add_items')
    expect((await sendTurn(session, peer.cookie, 'Draw the winding', { previous: 4 })).status).toBe(404)
  })

  it('follow the learning\'s published teaching guide and start a fresh context when it changes', async () => {
    const { reader, sessions, curated, lectureId, learningId, author: staffAuthor } = await sessionFixture()
    const guide = (method: string, body: object) => staffAuthor(`/learnings/${learningId}/guide`, method, body)
    expect((await json(await staffAuthor(`/learnings/${learningId}/guide/preview`, 'POST', {
      instructions: 'Preview test only.', question: 'How should I approach the problem?', locale: 'en',
    }))).explanation).toBe('Explanation from the configured provider.')
    expect((await author(reader.cookie, `/learnings/${learningId}/guide/preview`, 'POST', { instructions: 'x', question: 'y', locale: 'en' })).status).toBe(403)
    expect((await json(await guide('PUT', { revision: null, instructions: 'Demonstrate the reviewed learning method.' }))).guide)
      .toEqual({ instructions: 'Demonstrate the reviewed learning method.', revision: 0, publishedRevision: null })
    expect((await json(await guide('PATCH', { revision: 0, action: 'publish' }))).guide.publishedRevision).toBe(0)
    await expectStatus(guide('PUT', { revision: 0, instructions: 'Unpublished guide.' }), 200)
    expect((await json(await staffAuthor(`/learnings/${learningId}`))).workspace.guide)
      .toEqual({ instructions: 'Unpublished guide.', revision: 1, publishedRevision: 0 })

    const session = `${sessions}/${newId()}`
    await json(await sendTurn(session, reader.cookie, 'What should I study?', { citedSections: [curated], session: { lectureId } }))
    const { body } = modelProvider.lastChat()
    expect(systemPrompt(body)).toMatch(/Demonstrate the reviewed learning method/)
    expect(systemPrompt(body)).not.toMatch(/Unpublished guide/)
    expect(userInput(body)).not.toHaveProperty('answer')

    await expectStatus(guide('PATCH', { revision: 1, action: 'publish' }), 200)
    expect((await json(await call(session, { cookie: reader.cookie }))).turns[0].reply).toBeNull()
    await json(await sendTurn(session, reader.cookie, 'What should I study?', { citedSections: [curated], previous: 1 }))
    expect(historyTurns(modelProvider.lastChat().body)).toEqual([])
    expect(systemPrompt(modelProvider.lastChat().body)).toMatch(/<teaching_guide>[^]*Unpublished guide[^]*<\/teaching_guide>/)
  })

  it('stream replies, and record a reply the learner disconnected from so a retry replays it', async () => {
    const { reader, sessions, curated, lectureId } = await sessionFixture()
    const chat = `${sessions}/${newId()}`
    const streamTurn = (url: string, question: string, submissionId: string) => env.SITE.fetch(new Request(`${env.APP_ORIGIN}${url}/turns`, {
      method: 'POST',
      body: JSON.stringify({ question, locale: 'en', previous: 0, submissionId, citedSections: [curated], ownMaterials: [], session: { goal: '', lectureId } }),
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
    const replayed = await json(await sendTurn(other, reader.cookie, 'Check the arithmetic', { submissionId, citedSections: [curated], session: { lectureId } }))
    expect(replayed.turn).toEqual(recorded!.turns[0])
    expect(replayed.page.session.title).toBe('Check the arithmetic')
    expect(modelProvider.calls).toHaveLength(calls)
  })

  it('returns the same first-turn page to a duplicate submission that was already in flight', async () => {
    const { reader, sessions, curated, lectureId } = await sessionFixture()
    const id = newId()
    const chat = `${sessions}/${id}`
    const question = 'Why does the winding method work?'
    const submission = { question, locale: 'en', previous: 0, submissionId: newId(), citedSections: [curated],
      ownMaterials: [], session: { goal: 'Review windings', lectureId } }
    let saved: Awaited<ReturnType<typeof json>>
    const duplicate = await sendBeforeTurnBatch(chat, reader.cookie, submission, async () => {
      saved = await json(await sendTurn(chat, reader.cookie, question, submission))
    })
    expect(saved.page).toMatchObject({ session: { id, lectureId, goal: 'Review windings', title: question }, turns: [saved.turn] })
    expect(await json(duplicate)).toEqual(saved)
    expect(modelProvider.calls.filter(entry => entry.body && userInput(entry.body).question === question)).toHaveLength(2)
    const changed = await sendTurn(chat, reader.cookie, question, { ...submission, session: { lectureId, goal: 'Another goal' } })
    expect(await json(changed, 409)).toEqual({ error: 'conversation_changed' })
    const turns = await env.DB.prepare('SELECT turn_index FROM learning_session_turns WHERE session_id = ?').bind(id).all()
    expect(turns.results).toEqual([{ turn_index: 1 }])
  })

  it('leaves no session when the lecture revision changes just before the first-turn batch', async () => {
    const { reader, sessions, curated, lectureId } = await sessionFixture()
    const id = newId()
    const response = await sendBeforeTurnBatch(`${sessions}/${id}`, reader.cookie, {
      question: 'How should I wind it?', locale: 'en', previous: 0, submissionId: newId(), citedSections: [curated], session: { goal: '', lectureId },
    }, async () => {
      await sql('UPDATE learning_lectures SET revision = 3, published_revision = 3 WHERE id = ?', lectureId)
    })
    expect(await json(response, 409)).toEqual({ error: 'conversation_changed' })
    expect(await env.DB.prepare('SELECT 1 FROM learning_sessions WHERE id = ?').bind(id).first()).toBeNull()
    expect(await env.DB.prepare('SELECT 1 FROM learning_session_turns WHERE session_id = ?').bind(id).first()).toBeNull()
  })

  it('refuse a chat about a lecture or board outside the learning', async () => {
    const { reader, sessions, lectureId, staff, practice } = await sessionFixture()
    const other = newId()
    await expectStatus(author(staff.cookie, `/learnings/${other}`, 'PUT', { collectionId: practice.collection, title: 'Other', description: '', references: [], revision: null, owned: false }), 200)
    await expectStatus(author(staff.cookie, `/learnings/${other}`, 'PATCH', { action: 'publish', revision: 0 }), 200)
    const elsewhere = `${api}/learning/learnings/${other}/sessions/${newId()}`
    expect((await sendTurn(elsewhere, reader.cookie, 'About that lecture', { session: { lectureId } })).status).toBe(409)
    expect((await sendTurn(`${sessions}/${newId()}`, reader.cookie, 'Both', { session: { lectureId, boardId: newId() } })).status).toBe(400)
  })

  it('withhold a reply whose source is withdrawn while the tutor answers', async () => {
    const { staff, reader, sessions, curated, lectureId, lecturePath, materialId } = await sessionFixture()
    const session = `${sessions}/${newId()}`
    const { citations } = (await json(await sendTurn(session, reader.cookie, 'What should I study?', { citedSections: [curated], session: { lectureId } }))).turn.reply
    modelProvider.script(async () => {
      await manage(staff.cookie, `/materials/${materialId}`, 'PATCH', { revision: 0, action: 'withdraw' })
      return undefined
    })
    expect((await sendTurn(session, reader.cookie, 'What should I study?', { citedSections: [curated], previous: 1 })).status).toBe(409)
    expect((await call(citations[0].href, { cookie: reader.cookie })).status).toBe(404)
    expect((await json(await call(lecturePath, { cookie: reader.cookie }))).lecture.sections).toEqual([])
  })

  it('let the practice tutor teach with the guide and sources of the lecture whose checkpoint holds the question', async () => {
    const { reader, practice, readers, materialId, learningId, lectureId, author: staffAuthor, lectureInput, reference } = await sessionFixture()
    const learner = await signedIn('alice', { permissions: ['learning.view', 'practice.view', 'practice.submit', 'practice.explain'] })
    await sql('INSERT INTO group_members (group_id, user_id) VALUES (?, ?)', readers, learner.id)
    await expectStatus(staffAuthor(`/learnings/${learningId}/guide`, 'PUT', { revision: null, instructions: 'Demonstrate the reviewed learning method.' }), 200)
    await expectStatus(staffAuthor(`/learnings/${learningId}/guide`, 'PATCH', { revision: 0, action: 'publish' }), 200)

    // A second learning checks the same question with its own guide.
    const second = { learning: newId(), module: newId(), lecture: newId() }
    await expectStatus(staffAuthor(`/learnings/${second.learning}`, 'PUT', { collectionId: practice.collection, title: 'Crash course', description: '', references: [reference], revision: null, owned: false }), 200)
    await expectStatus(staffAuthor(`/modules/${second.module}`, 'PUT', { learningId: second.learning, title: 'Week 1', description: '', revision: null }), 200)
    await json(await staffAuthor(`/lectures/${second.lecture}`, 'PUT', { ...lectureInput, learningId: second.learning, moduleId: second.module }))
    await expectStatus(staffAuthor(`/lectures/${second.lecture}/deck`, 'PUT', { revision: 0, deck: simpleDeck() }), 200)
    await expectStatus(staffAuthor(`/learnings/${second.learning}/guide`, 'PUT', { revision: null, instructions: 'Coach with the crash-course method.' }), 200)
    for (const [path, revision] of [[`/learnings/${second.learning}`, 0], [`/modules/${second.module}`, 0], [`/lectures/${second.lecture}`, 1], [`/learnings/${second.learning}/guide`, 0]] as const) {
      await expectStatus(staffAuthor(path, 'PATCH', { action: 'publish', revision }), 200)
    }

    const explain = async (lecture?: string) => {
      const path = `${api}/practice/attempts/${newId()}`
      await json(await call(path, { cookie: learner.cookie, method: 'PUT', body: { slug: practice.resource, version: 1, ...(lecture && { lectureId: lecture }) } }))
      await json(await command(learner.cookie, path, 0, { type: 'answer', questionId: practice.questions[0]!.id, option: 'B' }))
      return json(await explainPractice(learner.cookie, path, practice.questions[0]!.id))
    }
    const reply = await explain()
    const citation = reply.citations[0]
    expect(citation.locator).toBe('Page 2')
    expect((await call(citation.href, { cookie: learner.cookie })).status).toBe(200)
    expect((await call(citation.href, { cookie: reader.cookie })).status).toBe(404)
    expect((await call(`${api}/tools/materials/${materialId}/0/0`, { cookie: learner.cookie })).status).toBe(404)
    const { body } = modelProvider.lastChat()
    // Without an origin, the earliest lecture that checks the question teaches it.
    expect(systemPrompt(body)).toMatch(/Demonstrate the reviewed learning method/)
    const input = userInput(body)
    expect(input).toMatchObject({ answer: expect.any(String), selected: 'B' })
    expect(input.studyMaterials[0].text).toBe(sourceText)
    expect(lectureId < second.lecture).toBe(true)

    await explain(second.lecture)
    expect(systemPrompt(modelProvider.lastChat().body)).toMatch(/Coach with the crash-course method/)
  })
})

describe('lecture media', () => {
  it('follows publication, serves verified range reads and grounds spoken or typed questions', async () => {
    const fixture = await learningFixture()
    await fixture.publishAll()
    const { staff, reader, readers, lectureDetails, sessions } = fixture
    const mediaLecture = newId()
    const draft = `/lectures/${mediaLecture}`
    const readPath = `${fixture.learningPath}/lectures/${mediaLecture}`
    const recording = new TextEncoder().encode('\u0000\u0000\u0000\u0014ftypisom-fixture')
    const send = (cookie: string, revision: number, file: Uint8Array = recording) =>
      upload(`${api}/learning/authoring${draft}/media?revision=${revision}&duration=40000`, cookie, 'video/mp4', file, 'PUT')
    const publish = (revision: number, action = 'publish') => fixture.author(draft, 'PATCH', { action, revision })
    const watcher = await signedIn('media-watch-only', { permissions: ['learning.view'] })
    const outsider = await signedIn('no-learning')
    await sql('INSERT INTO group_members (group_id, user_id) VALUES (?, ?)', readers, watcher.id)
    const mediaDetails = { ...lectureDetails, references: [], practice: null }
    const mediaInput = { ...mediaDetails, moduleId: fixture.moduleId, revision: null }
    expect((await json(await fixture.author(draft, 'PUT', mediaInput))).lecture.revision).toBe(0)
    expect((await send(reader.cookie, 0)).status).toBe(403)
    expect((await send(staff.cookie, 0, new TextEncoder().encode('fake mp4 file'))).status).toBe(400)
    const { lecture: uploaded } = await json(await send(staff.cookie, 0), 201)
    const { media } = uploaded
    expect(uploaded).toMatchObject({ id: mediaLecture, revision: 1, media: { contentType: 'video/mp4', durationMs: 40_000, cues: [] } })
    // A new lecture never comes with a recording: one comes only from an upload.
    expect((await fixture.author(`/lectures/${newId()}`, 'PUT', { ...mediaInput, media })).status).toBe(400)
    const draftFile = `${api}/learning/authoring${draft}/media/${media.id}`
    const playable = (revision: number) => `${readPath}/media/${media.id}?revision=${revision}`
    expect((await send(staff.cookie, 0)).status).toBe(409)
    expect(await streamStatus(call(draftFile, { cookie: staff.cookie }))).toBe(200)
    expect(await streamStatus(call(draftFile, { cookie: watcher.cookie }))).toBe(403)
    expect(await streamStatus(call(playable(1), { cookie: watcher.cookie }))).toBe(404)
    // A recording needs its transcript before the lecture can be published.
    expect((await publish(1)).status).toBe(409)

    const cues = [
      { startMs: 0, endMs: 3000, text: 'The primary winding is on the left.', chapter: 'Windings' },
      { startMs: 21_000, endMs: 24_000, text: 'A one-to-ten turns ratio reduces the secondary voltage to one tenth.' },
    ]
    expect((await fixture.author(draft, 'PUT', { ...mediaDetails, revision: 1, media: { ...media, id: newId(), cues } })).status).toBe(409)
    expect((await json(await fixture.author(draft, 'PUT', { ...mediaDetails, revision: 1, media: { ...media, cues } }))).lecture.revision).toBe(2)
    await expectStatus(fixture.author(`${draft}/deck`, 'PUT', { revision: 2, deck: simpleDeck() }), 200)
    await expectStatus(publish(3), 200)
    expect(await streamStatus(call(playable(3)))).toBe(401)
    expect(await streamStatus(call(playable(3), { cookie: outsider.cookie }))).toBe(403)
    expect((await json(await call(readPath, { cookie: watcher.cookie }))).lecture.media).toEqual({ ...media, cues })
    const part = await call(playable(3), { cookie: watcher.cookie, headers: { Range: 'bytes=4-7' } })
    expect(part.status).toBe(206)
    expect(Object.fromEntries(['Content-Type', 'Content-Range', 'Cache-Control'].map(name => [name, part.headers.get(name)])))
      .toEqual({ 'Content-Type': 'video/mp4', 'Content-Range': `bytes 4-7/${recording.byteLength}`, 'Cache-Control': 'no-store' })
    expect(new TextDecoder().decode(await part.arrayBuffer())).toBe('ftyp')
    expect(await streamStatus(call(playable(3), { cookie: watcher.cookie, method: 'HEAD' }))).toBe(200)

    const speech = `${readPath}/transcribe?locale=en`
    expect((await upload(speech, watcher.cookie, 'audio/wav', recordedQuestion)).status).toBe(403)
    expect((await upload(`${fixture.learningPath}/lectures/${newId()}/transcribe?locale=en`, reader.cookie, 'audio/wav', recordedQuestion)).status).toBe(404)
    expect((await upload(speech, reader.cookie, 'audio/wav', new Uint8Array(100))).status).toBe(400)
    expect(await json(await upload(speech, reader.cookie, 'audio/wav', recordedQuestion))).toEqual({ text: transcript })
    expect(fishAudioDouble.calls.at(-1)).toMatchObject({ path: 'asr', model: 'transcribe-2-pro', body: { language: 'en', ignoreTimestamps: 'true' } })

    const moment = { id: media.id, revision: 3, timeMs: 22_000 }
    const session = `${sessions}/${newId()}`
    const mediaChat = { session: { lectureId: mediaLecture } }
    expect((await sendTurn(session, reader.cookie, transcript, { ...mediaChat, media: { ...moment, revision: 2 } })).status).toBe(409)
    const reply = (await json(await sendTurn(session, reader.cookie, transcript, { ...mediaChat, media: moment, image: tutorImage }))).turn.reply
    expect(reply.citations[0].media).toEqual({ ...moment, timeMs: 21_000 })
    // The citation links to the recording itself at that moment.
    expect(reply.citations[0].href).toBe(`/api/v1/learning/learnings/${fixture.learningId}/lectures/${mediaLecture}/media/${media.id}?revision=3#t=21`)
    const parts = contentParts(modelProvider.lastChat().body) as { type: string; text: string }[]
    expect(parts.at(-1)).toEqual({ type: 'image_url', image_url: { url: tutorImage } })
    const input = userInput(modelProvider.lastChat().body)
    expect(input.playbackTimeMs).toBe(22_000)
    expect(input.studyMaterials).toEqual([expect.objectContaining({ kind: 'lecture_recording', text: cues[1]!.text })])

    // A lecture withdrawn while a question is transcribed is no longer answered.
    fishAudioDouble.duringNextRequest(() => sql('UPDATE learning_lectures SET publication = NULL, published_revision = NULL, published_module_id = NULL WHERE id = ?', mediaLecture))
    expect((await upload(speech, reader.cookie, 'audio/wav', recordedQuestion)).status).toBe(404)
    await expectStatus(publish(3), 200)

    expect((await json(await fixture.author(draft, 'PUT', { ...mediaDetails, revision: 3, media: { ...media, cues } }))).lecture.revision).toBe(4)
    expect(await streamStatus(call(playable(3), { cookie: watcher.cookie }))).toBe(200)
    await expectStatus(publish(4), 200)
    expect(await streamStatus(call(playable(3), { cookie: watcher.cookie }))).toBe(404)
    expect(await streamStatus(call(playable(4), { cookie: watcher.cookie }))).toBe(200)
    expect((await sendTurn(session, reader.cookie, transcript, { media: moment, previous: 1 })).status).toBe(409)

    // A details save without a recording keeps it, transcript and all.
    expect((await json(await fixture.author(draft, 'PUT', { ...mediaDetails, title: 'Windings on video', revision: 4 }))).lecture)
      .toMatchObject({ revision: 5, media: { ...media, cues } })
    // Removing the recording is its own action, for people: the published lecture keeps playing its own until it is
    // published again.
    const remove = (cookie: string, revision: number) => call(`${api}/learning/authoring${draft}/media?revision=${revision}`, { cookie, method: 'DELETE' })
    expect((await remove(reader.cookie, 5)).status).toBe(403)
    expect(await json(await remove(staff.cookie, 4), 409)).toEqual({ error: 'management_conflict' })
    expect((await json(await remove(staff.cookie, 5))).lecture).toMatchObject({ revision: 6, media: null })
    expect(await json(await remove(staff.cookie, 6), 409)).toEqual({ error: 'learning_sources_changed' })
    expect(await streamStatus(call(playable(4), { cookie: watcher.cookie }))).toBe(200)
    await expectStatus(publish(6, 'withdraw'), 200)
    expect(await streamStatus(call(playable(4), { cookie: watcher.cookie }))).toBe(404)
  })
})

describe('learner boards and materials', () => {
  async function boardFixture() {
    const fixture = await learningFixture()
    await fixture.publishAll()
    const { reader, peer, learningPath } = fixture
    await grant(reader.id, 'learning.boards')
    await grant(peer.id, 'learning.boards')
    await fixture.admit(peer)
    const boardId = newId()
    const sourceId = newId()
    const my = (path: string, method?: string, body?: unknown) => call(path, { cookie: reader.cookie, method, body })
    // A new board comes back as the learning lists it.
    expect((await json(await my(`${learningPath}/boards/${boardId}`, 'PUT', { title: 'Ratios' }))).board)
      .toEqual({ id: boardId, title: 'Ratios', goal: '', detailsRevision: 0 })
    // Learner boards hold the same items as lecture layers; a lecture note is a valid template.
    const [template] = (await readerCanvas(fixture)).items
    return {
      ...fixture, my, boardId, sourceId,
      note: (text: string) => ({ ...template, id: newId(), text }),
      board: `${learningPath}/boards/${boardId}`,
      privateSource: `${learningPath}/materials/${sourceId}`,
      transcript: `${fixture.sessions}/${newId()}`,
    }
  }
  const privateText = 'Privateworkbookxyz describes the winding ratio.'

  it('keeps boards and materials private to their owner and revision-guarded', async () => {
    const { reader, peer, staff, my, board, boardId, privateSource, note, learningPath, learningId, sourceId } = await boardFixture()
    expect((await json(await my(`${learningPath}/boards/${boardId}`, 'PUT', { title: 'Replayed' }))).board.title).toBe('Ratios')
    expect((await my(`${api}/learning/learnings/${newId()}/boards/${newId()}`, 'PUT', { title: 'Nowhere' })).status).toBe(404)
    expect((await call(`${learningPath}/boards/${newId()}`, { cookie: (await signedIn('no-boards', { permissions: ['learning.view'] })).cookie, method: 'PUT', body: { title: 'x' } })).status).toBe(403)
    const secondId = newId()
    const secondBoard = `${learningPath}/boards/${secondId}`
    await json(await my(`${learningPath}/boards/${secondId}`, 'PUT', { title: 'A second board' }))
    expect((await json(await my(board, 'PATCH', { title: 'Ratios', goal: 'Understand the direction of a ratio', detailsRevision: 0 }))).board)
      .toEqual({ id: boardId, title: 'Ratios', goal: 'Understand the direction of a ratio', detailsRevision: 1 })
    expect(await json(await my(board, 'PATCH', { title: 'Stale title', goal: 'Stale', detailsRevision: 0 }), 409)).toEqual({ error: 'details_changed' })
    const items = [note('A learner-owned note')]
    expect((await json(await my(`${board}/canvas`, 'PUT', { revision: 0, items }))).canvas).toEqual({ revision: 1, items })
    expect((await my(`${board}/canvas`, 'PUT', { revision: 0, items: [] })).status).toBe(409)
    expect(await json(await my(board))).toEqual({
      details: { id: boardId, title: 'Ratios', goal: 'Understand the direction of a ratio', detailsRevision: 1, learningId, learningTitle: 'Foundations' },
      canvas: { revision: 1, items },
    })
    expect((await json(await my(`${secondBoard}/canvas`))).canvas.items).toEqual([])
    const added = { id: sourceId, title: 'My workbook' }
    expect((await json(await my(privateSource, 'PUT', { title: 'My workbook', sections: [{ locator: 'Page 1', text: privateText }] }))).material).toEqual(added)
    expect((await json(await my(privateSource, 'PUT', { title: 'Replayed', sections: [{ locator: 'Page 9', text: 'Other' }] }))).material).toEqual(added)
    expect((await json(await my(privateSource))).material).toEqual({ id: sourceId, title: 'My workbook', sections: [{ locator: 'Page 1', text: privateText }] })
    const overview = (await json(await my(learningPath))).learning
    expect(ids(overview.boards)).toEqual([secondId, boardId].sort().reverse())
    expect(overview.materials).toEqual([added])
    expect((await json(await call(learningPath, { cookie: peer.cookie }))).learning).toMatchObject({ boards: [], materials: [] })

    for (const path of [board, secondBoard, privateSource]) expect((await call(path, { cookie: peer.cookie })).status).toBe(404)
    expect((await call(board, { cookie: staff.cookie })).status).toBe(404)
    expect((await call(`${board}/canvas`, { cookie: peer.cookie, method: 'PUT', body: { revision: 1, items: [] } })).status).toBe(404)
    await sql("DELETE FROM account_permissions WHERE user_id = ? AND permission = 'learning.boards'", reader.id)
    expect((await my(board)).status).toBe(403)
  })

  it('limit the boards and materials a learner adds to one learning', async () => {
    const { reader, my, learningId, learningPath } = await boardFixture()
    await env.DB.batch(Array.from({ length: 49 }, () =>
      env.DB.prepare("INSERT INTO learning_boards (id, user_id, learning_id, title) VALUES (?, ?, ?, 'Filler')").bind(newId(), reader.id, learningId)))
    expect(await json(await my(`${learningPath}/boards/${newId()}`, 'PUT', { title: 'One too many' }), 409)).toEqual({ error: 'board_limit' })
    await env.DB.batch(Array.from({ length: 24 }, () =>
      env.DB.prepare("INSERT INTO learner_materials (id, user_id, learning_id, title, sections) VALUES (?, ?, ?, 'Filler', '[]')")
        .bind(newId(), reader.id, learningId)))
    expect(await json(await my(`${learningPath}/materials/${newId()}`, 'PUT', { title: 'One too many', sections: [{ locator: '', text: 'Text' }] }), 409))
      .toEqual({ error: 'material_limit' })
  })

  it('lets only the owner delete a board or material, removing what belongs to it', async () => {
    const { reader, peer, my, board, boardId, privateSource, sourceId, transcript } = await boardFixture()
    await expectStatus(my(privateSource, 'PUT', { title: 'My workbook', sections: [{ locator: 'Page 1', text: privateText }] }), 200)
    await json(await sendTurn(transcript, reader.cookie, 'About this board', { items: [], session: { boardId } }))
    expect((await call(board, { cookie: peer.cookie, method: 'DELETE' })).status).toBe(404)
    await expectStatus(my(board, 'DELETE'), 204)
    expect((await my(board)).status).toBe(404)
    expect((await my(board, 'DELETE')).status).toBe(404)
    // A chat about a deleted board stays in the learning without its anchor.
    expect((await json(await my(transcript))).session.boardId).toBeNull()

    expect((await call(privateSource, { cookie: peer.cookie, method: 'DELETE' })).status).toBe(404)
    await expectStatus(my(privateSource, 'DELETE'), 204)
    expect((await my(privateSource)).status).toBe(404)
    expect(await env.DB.prepare('SELECT COUNT(*) AS n FROM learner_material_passages WHERE material_id = ?').bind(sourceId).first()).toEqual({ n: 0 })
  })

  it('runs durable tutor conversations over the learner\'s own materials and the learning\'s sources', async () => {
    const { reader, peer, my, board, boardId, privateSource, sourceId, transcript, curated, note, sessions } = await boardFixture()
    const [selectedNote, otherNote] = [note('A learner-owned note'), note('Never sent to the tutor')]
    await json(await my(board, 'PATCH', { title: 'Ratios', goal: 'Understand the direction of a ratio', detailsRevision: 0 }))
    await json(await my(`${board}/canvas`, 'PUT', { revision: 0, items: [selectedNote, otherNote] }))
    await expectStatus(my(privateSource, 'PUT', { title: 'My workbook', sections: [{ locator: 'Page 1', text: 'A different private page.' }, { locator: 'Page 4', text: privateText }] }), 200)
    const ask = (question: string, previous: number, fields: object = {}) => sendTurn(transcript, reader.cookie, question, { previous, items: [], ...fields })

    const initial = { submissionId: newId(), image: tutorImage, session: { boardId, goal: 'Understand the direction of a ratio' } }
    const first = await json(await ask('Start from my goal', 0, initial))
    expect(first.turn.reply.citations).toBeUndefined()
    expect(first.page.sources.filter((source: { ownMaterial?: boolean }) => !source.ownMaterial)).toHaveLength(2)
    expect(first.page.sources.filter((source: { ownMaterial?: boolean }) => source.ownMaterial)).toEqual([{ key: sourceId, title: 'My workbook', ownMaterial: true }])
    expect(systemPrompt(modelProvider.lastChat().body)).toMatch(/works on one of their own boards/)
    expect((await call(transcript, { cookie: peer.cookie })).status).toBe(404)
    expect(userInput(modelProvider.lastChat().body).goal).toBe('Understand the direction of a ratio')
    // The tutor knows which board the chat is about, and that it is not a Mistake board.
    expect(userInput(modelProvider.lastChat().body)).toMatchObject({ board: 'Ratios' })
    expect(userInput(modelProvider.lastChat().body)).not.toHaveProperty('mistakeBoard')
    const parts = contentParts(modelProvider.lastChat().body) as { type: string; text: string }[]
    expect(parts.at(-1)).toEqual({ type: 'image_url', image_url: { url: tutorImage } })
    expect(await (await my(transcript)).text()).not.toMatch(/data:image/)
    const calls = modelProvider.calls.length
    expect((await json(await ask('Start from my goal', 0, initial))).turn.index).toBe(1)
    expect(modelProvider.calls).toHaveLength(calls)
    expect((await ask('Different message', 0, initial)).status).toBe(409)

    const second = (await json(await ask('Privateworkbookxyz', 1, { ownMaterials: [sourceId] }))).turn
    expect(second.reply.citations[0].locator).toBe('Page 4')
    expect(await (await my(second.reply.citations[0].href)).text()).toMatch(/Privateworkbookxyz/)
    expect((await call(second.reply.citations[0].href, { cookie: peer.cookie })).status).toBe(404)
    const pin = `${board}/canvas/tutor/${second.reply.canvasOutputId}/note`
    expect((await json(await my(pin, 'PUT', { revision: 1, x: 10, y: 20 }))).canvas.tutorItems[0].outputId).toBe(second.reply.canvasOutputId)
    expect((await my(pin, 'DELETE', { revision: 1 })).status).toBe(409)
    expect((await ask('Stale conversation', 1)).status).toBe(409)

    scriptCanvasDrawing()
    const third = (await json(await ask('Draw the winding', 2, { items: [selectedNote.id], ownMaterials: [sourceId], citedSections: [curated] }))).turn
    expect(third.reply.canvas.updates[0].id).toBe(selectedNote.id)
    expect(third.objects).toEqual([selectedNote])
    const applied = await json(await my(`${board}/canvas/tutor/${third.reply.canvasOutputId}/drawing`, 'PUT', { revision: 2 }))
    expect(applied.canvas.tutorItems).toContainEqual(expect.objectContaining({ item: expect.objectContaining({ id: selectedNote.id }) }))
    const context = userInput(modelProvider.lastChat().body)
    expect(historyTurns(modelProvider.lastChat().body).filter(turn => turn.role === 'user').at(-1)!.text).toBe('Privateworkbookxyz')
    expect(context.selectedCanvasItems.map((item: { id: string }) => item.id)).toEqual([selectedNote.id])
    expect(JSON.stringify(context)).not.toMatch(/Never sent to the tutor/)
    expect((await json(await my(`${transcript}?before=2`))).turns.map((turn: { index: number }) => turn.index)).toEqual([1])

    const resumed = await signedIn('learning-reader')
    const reopened = await json(await call(transcript, { cookie: resumed.cookie }))
    // The kept drawing is retired from the turn, so a reopened chat no longer offers it.
    expect(reopened.turns.at(-1)).toEqual({ ...third, objects: [], reply: { ...third.reply, canvas: { ...third.reply.canvas, shapes: [], updates: [] } } })
    expect(reopened.selection.ownMaterials).toEqual([sourceId])
    const otherTranscript = `${sessions}/${newId()}`
    // A board made from a checkpoint attempt is a Mistake board to the tutor.
    await env.DB.prepare('UPDATE learning_boards SET attempt_id = ? WHERE id = ?').bind(newId(), boardId).run()
    await json(await sendTurn(otherTranscript, reader.cookie, 'Another chat', { items: [], session: { boardId } }))
    expect(userInput(modelProvider.lastChat().body)).toMatchObject({ board: 'Ratios', mistakeBoard: true })
    expect((await json(await call(otherTranscript, { cookie: resumed.cookie }))).selection.ownMaterials).toEqual([])
    await expectStatus(my(otherTranscript, 'DELETE'), 204)
    expect((await my(otherTranscript)).status).toBe(404)
  })

  it('drops sources the learner can no longer use from conversations and boards', async () => {
    const { staff, reader, materialId, learningPath, my, board, boardId, privateSource, sourceId, transcript, curated, note } = await boardFixture()
    const items = [note('A learner-owned note')]
    await json(await my(`${board}/canvas`, 'PUT', { revision: 0, items }))
    await expectStatus(my(privateSource, 'PUT', { title: 'My workbook', sections: [{ locator: 'Page 4', text: privateText }] }), 200)
    const ask = (question: string, previous: number, fields: object = {}) => sendTurn(transcript, reader.cookie, question, { previous, items: [], ...fields })
    await json(await ask('Start from my goal', 0, { session: { boardId } }))
    const privateTurn = (await json(await ask('Privateworkbookxyz', 1, { ownMaterials: [sourceId] }))).turn
    scriptCanvasDrawing()
    const drawn = (await json(await ask('Draw the winding', 2, { items: [items[0]!.id], ownMaterials: [sourceId], citedSections: [curated] }))).turn
    await json(await my(`${board}/canvas/tutor/${drawn.reply.canvasOutputId}/drawing`, 'PUT', { revision: 1 }))

    // The learning's material is withdrawn: what rested on it no longer shows.
    await expectStatus(manage(staff.cookie, `/materials/${materialId}`, 'PATCH', { revision: 0, action: 'withdraw' }), 200)
    expect((await json(await my(transcript))).sources.filter((source: { ownMaterial?: boolean }) => !source.ownMaterial)).toEqual([])
    expect((await ask('Use the old edition', 3, { citedSections: [curated] })).status).toBe(409)
    expect((await json(await my(transcript))).turns.at(-1).reply).toBeNull()
    const revoked = (await json(await my(board))).canvas
    expect(revoked.tutorItems ?? []).not.toContainEqual(expect.objectContaining({ outputId: drawn.reply.canvasOutputId }))
    expect(revoked.items).toEqual(items)
    await expectStatus(manage(staff.cookie, `/materials/${materialId}`, 'PATCH', { revision: 0, action: 'publish' }), 200)

    await expectStatus(my(privateSource, 'DELETE'), 204)
    expect((await my(privateTurn.reply.citations[0].href)).status).toBe(404)
    expect(await env.DB.prepare('SELECT COUNT(*) AS count FROM learner_material_passages WHERE material_id = ?').bind(sourceId).first('count')).toBe(0)
    // A material never changes once added: a replacement is a new material, which the old citation does not reach.
    await expectStatus(my(`${learningPath}/materials/${newId()}`, 'PUT', { title: 'Replacement workbook', sections: [{ locator: 'Page 1', text: 'Different content.' }] }), 200)
    expect((await my(privateTurn.reply.citations[0].href)).status).toBe(404)
    const turns = (await json(await my(transcript))).turns
    expect(turns.map((turn: { reply: object | null }) => turn.reply !== null)).toEqual([true, false, false])
    await json(await ask('Can we continue?', 3))
    expect(JSON.stringify(modelProvider.lastChat().body.messages)).not.toMatch(/Privateworkbookxyz|Draw the winding/)
    expect((await json(await my(board))).canvas.items).toEqual(items)
  })

  it('exports the learner\'s own records page by page without tutor drawings', async () => {
    const { reader, peer, my, board, boardId, privateSource, transcript, note } = await boardFixture()
    const items = [note('A learner-owned note')]
    await json(await my(`${board}/canvas`, 'PUT', { revision: 0, items }))
    await expectStatus(my(privateSource, 'PUT', { title: 'My workbook', sections: [{ locator: 'Page 1', text: 'Different content.' }] }), 200)
    scriptCanvasDrawing()
    await json(await sendTurn(transcript, reader.cookie, 'Draw the winding', { items: [], session: { boardId } }))
    await sql("DELETE FROM account_permissions WHERE user_id = ? AND permission = 'learning.boards'", reader.id)

    const first = await json(await my(`${api}/learning/export`))
    expect(first.accountId).toBe(reader.id)
    const records = [...first.records]
    for (let cursor = first.nextCursor; cursor;) {
      const page = await json(await my(`${api}/learning/export?cursor=${cursor}`))
      expect(page.nextCursor).not.toBe(cursor)
      records.push(...page.records)
      cursor = page.nextCursor
    }
    expect(records).toContainEqual(expect.objectContaining({ kind: 'board', id: boardId, items }))
    expect(records).toContainEqual(expect.objectContaining({ kind: 'lecture_board', items: [expect.objectContaining({ text: 'My private notes' })] }))
    expect(records).toContainEqual(expect.objectContaining({ kind: 'material', sections: [expect.objectContaining({ text: 'Different content.' })] }))
    expect(records).toContainEqual(expect.objectContaining({ kind: 'session_question', question: 'Draw the winding' }))
    // A staff learning is not the learner's to export.
    expect(records.some(record => record.kind === 'learning' || record.kind === 'lecture')).toBe(false)
    expect(JSON.stringify(records)).not.toContain('Primary winding')
    expect((await json(await call(`${api}/learning/export`, { cookie: peer.cookie }))).records).toEqual([])
  })

  it('transcribes spoken questions only on the owner\'s board', async () => {
    const { reader, peer, board } = await boardFixture()
    const speech = `${board}/transcribe?locale=en`
    expect((await upload(speech, (await signedIn('no-explain', { permissions: ['learning.view', 'learning.boards'] })).cookie, 'audio/wav', recordedQuestion)).status).toBe(403)
    expect((await upload(speech, peer.cookie, 'audio/wav', recordedQuestion)).status).toBe(404)
    expect(await json(await upload(speech, reader.cookie, 'audio/wav', recordedQuestion))).toEqual({ text: transcript })
  })
})
