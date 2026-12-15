import { seedModelProfile } from './helpers/ai'
import { addOwnMaterial } from './helpers/materials'
import { env } from 'cloudflare:workers'
import { beforeAll, describe, expect, it } from 'vitest'
import { boardLimits, boardObjectLimits, learnerLesson, newId, pageLimits, requestBodyLimits, tutorConversationLimits } from '@testready/shared'
import { api, call, expectStatus, json } from './helpers/api'
import { sql, type TestAccount, grant, count, signedIn, choose, startAttempt, command } from './helpers/fixtures'
import { sampleLesson, lessonSave } from './helpers/lessons'
import { author, learningFixture, scriptBoardDrawing } from './helpers/learning'
import { askTutor, conversationPath, conversationsPath, explainPractice } from './helpers/tutor'
import { sortCursorOf } from '../src/platform/request'
import { modelProvider } from './helpers/model-provider'
import { exportedRecords, exportPages, exportPath } from './helpers/export'
import { keptOnBoard, saveBoard } from './helpers/boards'

/** A published learning whose reader and peer may also keep boards and materials in it. */
async function fixture() {
  const learning = await learningFixture()
  await learning.publishAll()
  await grant(learning.reader.id, 'learning.boards')
  await grant(learning.peer.id, 'learning.boards')
  await learning.admit(learning.peer)
  const as = (account: TestAccount) => (url: string, method?: string, body?: unknown) => call(url, { cookie: account.cookie, method, body })
  return { ...learning, as }
}

/** The statement that inserts a tutor conversation the learner already has in a learning, last updated at `updatedAt`. */
const conversationRow = (userId: string, learningId: string, id = newId(), updatedAt = Date.now()) =>
  env.DB.prepare(`INSERT INTO tutor_conversations (id, user_id, kind, learning_id, title, updated_at)
    VALUES (?, ?, 'learning', ?, 'Saved chat', ?)`).bind(id, userId, learningId, updatedAt)

/** Inserts a tutor conversation the learner already has in a learning. */
const savedConversation = (userId: string, learningId: string, id = newId()) => conversationRow(userId, learningId, id).run().then(() => id)

beforeAll(() => seedModelProfile('openai/gpt-4o', 'openrouter'))

describe('learning conversations after access changes', () => {
  it('can still be deleted by their owner once the learning is withdrawn', async () => {
    const { reader, peer, staff, learningId, author: staffAuthor } = await fixture()
    const id = await savedConversation(reader.id, learningId)
    await expectStatus(staffAuthor(`/learnings/${learningId}`, 'PATCH', { action: 'withdraw', revision: 0 }), 200)
    expect((await call(conversationPath(id), { cookie: reader.cookie })).status).toBe(404)
    expect((await call(conversationPath(id), { cookie: peer.cookie, method: 'DELETE' })).status).toBe(404)
    expect((await call(conversationPath(id), { cookie: staff.cookie, method: 'DELETE' })).status).toBe(404)
    await expectStatus(call(conversationPath(id), { cookie: reader.cookie, method: 'DELETE' }), 204)
    expect(await count('SELECT COUNT(*) AS count FROM tutor_conversations WHERE id = ?', id)).toBe(0)
  })
})

describe('lectures and boards within their learning', () => {
  it('are reached only through the learning they belong to', async () => {
    const { reader, practice, lectureId, lecturePath, learningPath, as } = await fixture()
    await grant(reader.id, 'learning.create')
    const mine = as(reader)
    // Another learning the reader can open: their own, on the same collection.
    const own = newId()
    await expectStatus(author(reader.cookie, `/learnings/${own}`, 'PUT', { collectionId: practice.collection, title: 'Mine', description: '', references: [], revision: null, owned: true }), 200)
    const elsewhere = `${api}/learning/learnings/${own}`
    expect((await mine(lecturePath)).status).toBe(200)
    const board = newId()
    await json(await mine(`${learningPath}/boards/${board}`, 'PUT', { title: 'Board' }))
    const note = { id: newId(), kind: 'note', box: { x: 0, y: 0, width: 200, height: 100 }, text: 'Mine', color: 'yellow' }
    const misplaced: [string, string?, unknown?][] = [
      [`${elsewhere}/lectures/${lectureId}`],
      [`${elsewhere}/boards/${newId()}`, 'PUT', { lectureId }],
      [`${elsewhere}/lectures/${lectureId}/progress`, 'PUT', { revision: 1, step: 1 }],
      [`${elsewhere}/lectures/${lectureId}/answers`, 'POST', { revision: 1, questionId: 'check', response: choose('A') }],
      [`${elsewhere}/boards/${board}`],
      [`${elsewhere}/boards/${board}`, 'PATCH', { title: 'Moved', goal: '', detailsRevision: 0 }],
      [`${elsewhere}/boards/${board}/items`, 'PUT', { revision: 0, put: [note], remove: [] }],
      [`${elsewhere}/boards/${board}`, 'DELETE'],
    ]
    for (const [path, method, body] of misplaced) expect([path, method, (await mine(path, method, body)).status]).toEqual([path, method, 404])
    expect((await json(await mine(`${learningPath}/boards/${board}`))).details.title).toBe('Board')
  })
})

describe('tutor conversation lists', () => {
  it('page newest first by keyset and end with a full last page', async () => {
    const { reader, learningId } = await fixture()
    const size = pageLimits.tutorConversations
    const ids = Array.from({ length: size * 2 }, () => newId())
    // Each conversation was last updated one millisecond after the one before it.
    await env.DB.batch(ids.map((id, index) => conversationRow(reader.id, learningId, id, 1000 + index)))
    const newestFirst = [...ids].reverse()
    const list = `${conversationsPath}?kind=learning&learningId=${learningId}`
    const first = await json(await call(list, { cookie: reader.cookie }))
    expect(first.conversations.map((conversation: { id: string }) => conversation.id)).toEqual(newestFirst.slice(0, size))
    expect(first.nextCursor).toBe(`${1000 + size}:${ids[size]}`)
    const last = await json(await call(`${list}&cursor=${first.nextCursor}`, { cookie: reader.cookie }))
    expect(last.conversations.map((conversation: { id: string }) => conversation.id)).toEqual(newestFirst.slice(size))
    expect(last.nextCursor).toBeNull()
  })
})

describe('account data export', () => {
  it('exports the learner’s question after their Practice Tutor reply goes out of reach', async () => {
    const { reader, practice } = await fixture()
    await grant(reader.id, 'practice.view', 'practice.submit', 'practice.answers', 'practice.explain')
    const { path, attempt } = await startAttempt(reader.cookie, { slug: practice.slug, version: 1 })
    const questionId = attempt.currentQuestion.question.id
    await expectStatus(command(reader.cookie, path, 0, { type: 'answer', questionId, response: choose('B') }), 200)
    const { turn, conversation } = await json(await explainPractice(reader.cookie, path, questionId))
    const exportedTurn = async () => (await exportedRecords(reader.cookie)).find(record => record.kind === 'turn')
    expect(await exportedTurn()).toMatchObject({ reply: { explanation: turn.reply.explanation } })
    await sql("DELETE FROM account_permissions WHERE user_id = ? AND permission = 'practice.answers'", reader.id)
    expect((await call(conversationPath(conversation.id), { cookie: reader.cookie })).status).toBe(404)
    expect(await exportedTurn()).toMatchObject({ question: turn.question, reply: null })
  })

  it('keeps a single oversized record, then continues across kinds within the next page budget', async () => {
    const { reader, learningId } = await fixture()
    const material = newId()
    await sql(`INSERT INTO materials (id, user_id, learning_id, revision, published_revision, publication)
      VALUES (?, ?, ?, 0, 0, '{"title":"Export volume","file":null}')`, material, reader.id, learningId)
    const sections = [newId(), newId(), newId()]
    await env.DB.batch(sections.map((id, position) => env.DB.prepare(`
      INSERT INTO material_sections (material_id, revision, position, id, locator, text, format) VALUES (?, 0, ?, ?, '', ?, 'plain')
    `).bind(material, position, id, '文'.repeat(position === 0 ? Math.ceil(pageLimits.exportBytes / 3) : Math.ceil(pageLimits.exportBytes / 5)))))
    await savedConversation(reader.id, learningId)
    const pages = await exportPages(reader.cookie)
    expect(pages.map(page => page.records.map(record => record.kind))).toEqual([
      ['material'], ['materialSection'], ['materialSection'], ['materialSection', 'conversation'],
    ])
    for (const page of pages) {
      if (page.records.length > 1) {
        const bytes = page.records.reduce((total, record) => total + new TextEncoder().encode(JSON.stringify(record)).length, 0)
        expect(bytes).toBeLessThanOrEqual(pageLimits.exportBytes)
      }
    }
    expect(pages.flatMap(page => page.records).flatMap(record => record.kind === 'materialSection' ? [record.section.id] : [])).toEqual(sections)
  })

  it('checks the shared cursor length as well as the export kind and key types', async () => {
    const reader = await signedIn('export-cursor')
    for (const cursor of [sortCursorOf('attempt', 'x'.repeat(pageLimits.cursorChars)), sortCursorOf('bad', 'id'), sortCursorOf('turn', 'id', 0.5)]) {
      expect((await call(`${exportPath}?cursor=${cursor}`, { cookie: reader.cookie })).status).toBe(400)
    }
  })

  it('ends with a full last page, without a cursor to an empty one', async () => {
    const { reader, learningId } = await fixture()
    await env.DB.batch(Array.from({ length: pageLimits.exportRecords }, () => conversationRow(reader.id, learningId, newId(), 0)))
    const page = await json(await call(exportPath, { cookie: reader.cookie }))
    expect(page.records.map((record: { kind: string }) => record.kind)).toEqual(Array(pageLimits.exportRecords).fill('conversation'))
    expect(page.nextCursor).toBeNull()
  })

  it('exports the learner\'s conversations with their questions and replies and their boards after their grants change, without drawings they did not keep', async () => {
    const { reader, peer, as, learningId, learningPath } = await fixture()
    const mine = as(reader)
    const boardId = newId()
    await json(await mine(`${learningPath}/boards/${boardId}`, 'PUT', { title: 'Ratios' }))
    scriptBoardDrawing()
    const conversationId = newId()
    const { turn } = await json(await askTutor(reader.cookie, { kind: 'learning', question: 'Draw the winding', place: { learningId, boardId } }, conversationId))
    // The turn is exported with its reply as the learner sees it, with the proposal it staged as it is now.
    const exportedTurn = async () => (await exportedRecords(reader.cookie)).find(record => record.kind === 'turn')
    expect(await exportedTurn()).toMatchObject({ conversationId, index: 1, question: 'Draw the winding', steers: [],
      reply: { explanation: turn.reply.explanation, proposalId: turn.reply.proposalId, proposal: turn.reply.proposal } })
    // A drawing the learner discards is no longer exported with its turn.
    await expectStatus(mine(`${learningPath}/boards/${boardId}/proposals/${turn.reply.proposalId}`, 'DELETE'), 204)
    expect(await exportedTurn()).not.toHaveProperty('reply.proposal')
    await sql("DELETE FROM account_permissions WHERE user_id = ? AND permission = 'learning.boards'", reader.id)
    const pages = await exportPages(reader.cookie)
    expect(pages[0]!.accountId).toBe(reader.id)
    const records = pages.flatMap(page => page.records)
    expect(records).toContainEqual(expect.objectContaining({ kind: 'board', id: boardId, title: 'Ratios' }))
    expect(records.filter(record => record.kind === 'boardItem')).toEqual([])
    expect(records).toContainEqual({ kind: 'conversation', id: conversationId, place: { kind: 'learning', learningId, lectureId: null, boardId },
      title: 'Draw the winding', updatedAt: expect.any(Number) })
    // A staff learning is not the learner's to export.
    expect(records.some(record => record.kind === 'learning' || record.kind === 'lecture')).toBe(false)
    expect(await exportedRecords(peer.cookie)).toEqual([])
  })

  it('pages through every kind of record by key, including own learnings and kept tutor board items', async () => {
    const { reader, peer, as, learningId, learningPath, lectureId, lecturePath, practice } = await fixture()
    await grant(reader.id, 'learning.create')
    const mine = as(reader)
    const own = { learning: newId(), module: newId(), lecture: newId() }
    await expectStatus(author(reader.cookie, `/learnings/${own.learning}`, 'PUT', { collectionId: practice.collection, title: 'My plan', description: 'For me', references: [], revision: null, owned: true }), 200)
    await expectStatus(author(reader.cookie, `/modules/${own.module}`, 'PUT', { learningId: own.learning, title: 'Week 1', description: '', revision: null }), 200)
    await json(await author(reader.cookie, `/lectures/${own.lecture}`, 'PUT', {
      learningId: own.learning, moduleId: own.module, title: 'Ratios', objectives: 'Read ratios.', references: [], practice: null, revision: null,
    }))
    const lesson = sampleLesson()
    await expectStatus(author(reader.cookie, `/lectures/${own.lecture}/lesson`, 'PUT', lessonSave(0, lesson)), 200)

    const boards = Array.from({ length: 3 }, () => newId()).sort()
    for (const id of boards) await json(await mine(`${learningPath}/boards/${id}`, 'PUT', { title: `Board ${id}` }))
    const workbook = { id: newId(), sections: [{ id: newId(), locator: 'Page 1', text: 'Workbook text.', format: 'plain' as const }] }
    await expectStatus(addOwnMaterial(reader.cookie, learningPath, workbook.id, { title: 'Workbook', sections: workbook.sections, file: null }), 200)
    const note = { id: newId(), kind: 'note', box: { x: 0, y: 0, width: 240, height: 156 }, text: 'Lecture note', color: 'yellow' }
    const lectureBoard = newId()
    await expectStatus(mine(`${learningPath}/boards/${lectureBoard}`, 'PUT', { lectureId }), 200)
    await expectStatus(saveBoard(reader.cookie, `${learningPath}/boards/${lectureBoard}/items`, 0, [note]), 200)
    await json(await mine(`${lecturePath}/answers`, 'POST', { revision: 1, questionId: 'check', response: choose('B') }))
    await json(await mine(`${lecturePath}/answers`, 'POST', { revision: 1, questionId: 'check', response: choose('A') }))
    await expectStatus(mine(`${lecturePath}/progress`, 'PUT', { revision: 1, step: 3 }), 204)
    // A tutor note the learner kept is an item of their board, exported with the sources it rests on.
    const kept = { id: newId(), kind: 'note', box: { x: 0, y: 0, width: 200, height: 100 }, text: 'Kept tutor note', color: 'yellow',
      evidence: [{ materialId: workbook.id, revision: 0, sectionId: workbook.sections[0]!.id }] }
    const { evidence, ...keptItem } = kept
    await keptOnBoard(boards[0]!, keptItem, evidence)
    await sql(`INSERT INTO tutor_proposals (id, user_id, board_id, expires_at, evidence, draft) VALUES (?, ?, ?, ?, '[]', '{}')`,
      newId(), reader.id, boards[1], Date.now() + boardLimits.proposalTtlMs)
    await env.DB.batch(Array.from({ length: pageLimits.exportRecords }, () => conversationRow(reader.id, learningId)))
    await savedConversation(peer.id, learningId)

    const pages = await exportPages(reader.cookie)
    const records = pages.flatMap(page => page.records)
    expect(pages.slice(0, -1).every(page => page.records.length === pageLimits.exportRecords)).toBe(true)
    expect(records.map(record => record.kind)).toEqual([
      'learning', 'module', 'lecture', 'lessonPage', 'material', 'materialSection', 'board', 'board', 'board', 'board', 'boardItem', 'boardItem', 'progress', 'attempt', 'answer', 'answer',
      ...Array(pageLimits.exportRecords).fill('conversation'),
    ])
    // An own learning is exported whole, as its drafts with its guide.
    expect(records[0]).toEqual({ kind: 'learning', id: own.learning, collectionId: practice.collection, title: 'My plan', description: 'For me', references: [], guide: null })
    expect(records).toContainEqual({ kind: 'module', id: own.module, learningId: own.learning, title: 'Week 1', position: 1, description: '' })
    expect(records).toContainEqual({ kind: 'lecture', id: own.lecture, learningId: own.learning, moduleId: own.module, title: 'Ratios', position: 1,
      objectives: 'Read ratios.', references: [], practice: null, lesson: { version: lesson.version, lang: lesson.lang } })
    // Its lesson's pages follow as records of their own, so a lesson of any size pages like the rest.
    expect(records.filter(record => record.kind === 'lessonPage')).toEqual(lesson.pages.map((page, position) => ({ kind: 'lessonPage', lectureId: own.lecture, position, page })))
    expect(records.filter(record => record.kind === 'board').map(record => record.id)).toEqual([...boards, lectureBoard].sort())
    expect(records).toContainEqual({ kind: 'board', id: boards[0], learningId, lectureId: null, title: `Board ${boards[0]}`, goal: '' })
    expect(records.filter(record => record.kind === 'boardItem')).toEqual([{ kind: 'boardItem', boardId: boards[0], item: kept },
      { kind: 'boardItem', boardId: lectureBoard, item: note }])
    expect(records).toContainEqual({ kind: 'material', id: workbook.id, learningId, title: 'Workbook', file: null })
    expect(records).toContainEqual({ kind: 'materialSection', materialId: workbook.id, position: 0, section: { ...workbook.sections[0], page: null, start: null } })
    expect(records).toContainEqual({ kind: 'board', id: lectureBoard, learningId, lectureId, title: null, goal: '' })
    expect(records).toContainEqual({ kind: 'progress', lectureId, revision: 1, completed: true, step: 3 })
    // The learner's answers to question stops are answers of their lesson attempt, misses included, without the lesson's
    // key or feedback.
    const lessonAttempt = records.find(record => record.kind === 'attempt') as { id: string }
    expect(lessonAttempt).toEqual({
      kind: 'attempt', id: expect.any(String), mode: 'lesson', set: null, learningId: null, examId: null, lesson: { lectureId, revision: 1 },
      title: 'Study and practise', questionCount: 1, status: 'in_progress', position: 0, revision: 0, updatedAt: expect.any(Number),
    })
    expect(records.filter(record => record.kind === 'answer')).toEqual([false, true].map(correct => ({
      kind: 'answer', attemptId: lessonAttempt.id, position: 0, questionId: 'check', set: null, lesson: { lectureId, revision: 1 },
      response: choose(correct ? 'A' : 'B'), correct, answeredAt: expect.any(Number),
    })))
    expect(JSON.stringify(records.filter(record => record.kind === 'answer'))).not.toMatch(/feedback|primary/)

    const cursor = (parts: unknown) => btoa(JSON.stringify(parts)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')
    for (const invalid of ['x', cursor(['unknown', newId()]), cursor(['board']), cursor(['turn', newId()]), cursor(['board', newId(), 'extra']),
      cursor(['turn', newId(), 'first'])]) {
      expect((await mine(`${exportPath}?cursor=${invalid}`)).status, invalid).toBe(400)
    }
  })
})

describe('learner record caps', () => {
  it('limit tutor conversations per account', async () => {
    const { reader, peer, learningId } = await fixture()
    await env.DB.batch(Array.from({ length: tutorConversationLimits.perAccount }, (_, index) =>
      conversationRow(reader.id, learningId, newId(), index)))
    const ask = (cookie: string) => askTutor(cookie, { kind: 'learning', question: 'First question', place: { learningId } })
    expect(await json(await ask(reader.cookie), 409)).toEqual({ error: 'conversation_limit' })
    expect(await count('SELECT COUNT(*) AS count FROM tutor_conversations WHERE user_id = ?', reader.id)).toBe(tutorConversationLimits.perAccount)
    expect((await json(await ask(peer.cookie))).conversation).toMatchObject({ title: 'First question', place: { learningId, lectureId: null, boardId: null } })
    // A conversation started while the first question's run answers fills the last place: the turn is refused by the limit.
    await env.DB.prepare('DELETE FROM tutor_conversations WHERE user_id = ? AND id = (SELECT MIN(id) FROM tutor_conversations WHERE user_id = ?)').bind(reader.id, reader.id).run()
    modelProvider.duringNextInference(async () => { await conversationRow(reader.id, learningId, newId(), 0).run() })
    expect(await json(await ask(reader.cookie), 409)).toEqual({ error: 'conversation_limit' })
    expect(await count('SELECT COUNT(*) AS count FROM tutor_conversations WHERE user_id = ?', reader.id)).toBe(tutorConversationLimits.perAccount)
  })
})

describe('tutor proposals', () => {
  it('never apply another learner\'s tutor proposal to a board', async () => {
    const { reader, peer, learningPath, as } = await fixture()
    const board = newId()
    await json(await as(peer)(`${learningPath}/boards/${board}`, 'PUT', { title: 'Peer board' }))
    const proposal = newId()
    const draft = JSON.stringify({ original: [],
      drawing: { shapes: [{ id: newId(), kind: 'label', box: { x: 0, y: 0, width: 100, height: 60 }, text: 'Reader box', color: 'blue' }], updates: [] } })
    await sql(`INSERT INTO tutor_proposals (id, user_id, board_id, evidence, draft, expires_at)
      VALUES (?, ?, ?, '[]', ?, ?)`, proposal, reader.id, board, draft, Date.now() + boardLimits.proposalTtlMs)
    for (const [method, body] of [['PUT', { revision: 0 }], ['DELETE', undefined]] as const) {
      const response = await as(peer)(`${learningPath}/boards/${board}/proposals/${proposal}`, method, body)
      expect([404, 409], method).toContain(response.status)
    }
    expect(await env.DB.prepare('SELECT draft FROM tutor_proposals WHERE id = ?').bind(proposal).first('draft')).toBe(draft)
    expect((await json(await as(peer)(`${learningPath}/boards/${board}/items`))).content).toEqual({ revision: 0, items: [], nextCursor: null })
  })
})

const lectureNote = (text: string) => ({ id: newId(), kind: 'note', box: { x: 0, y: 0, width: 240, height: 156 }, text, color: 'yellow' })
const stroke = { kind: 'stroke', box: { x: 10, y: 10, width: 120, height: 40 }, color: 'blue', points: [0, 0, 50, 50, 100, 100] }

describe('lecture boards', () => {
  it('open with the lecture, which has none until the learner first draws', async () => {
    const { reader, lecturePath, lesson, as } = await fixture()
    const page = await json(await as(reader)(lecturePath))
    expect(page.board).toBeNull()
    const { pages, ...header } = learnerLesson(lesson)
    expect(page.lecture.lesson).toEqual(header)
    expect(page.lesson.pages).toEqual(pages)
    // Publishing prepared the narration of each step that says something.
    expect(Object.keys(page.lesson.narration)).toEqual(['s1', 's2'])
  })

  it('are made once per learner and lecture by the board create call, and then are boards like any other', async () => {
    const { reader, peer, lectureId, learningId, learningPath, lecturePath, as, admit } = await fixture()
    // Reading the lecture is enough: a lecture's board needs no `learning.boards`.
    const learner = await signedIn('lecture-learner', { permissions: ['learning.view'] })
    await admit(learner)
    const [first, second] = [newId(), newId()]
    const create = (id: string, account = learner) => as(account)(`${learningPath}/boards/${id}`, 'PUT', { lectureId })
    const summary = { id: first, title: 'Study and practise', goal: '', detailsRevision: 0 }
    expect(await json(await create(first))).toEqual({ board: summary })
    // A repeated or concurrent create for the lecture answers with the board the learner has.
    expect(await json(await create(second))).toEqual({ board: summary })
    expect(await count('SELECT COUNT(*) AS count FROM learning_boards WHERE user_id = ?', learner.id)).toBe(1)
    expect((await json(await as(learner)(lecturePath))).board).toEqual({ id: first, content: { revision: 0, items: [], nextCursor: null } })

    const board = `${learningPath}/boards/${first}`
    const items = `${board}/items`
    const note = lectureNote('The supply side')
    const ink = { ...stroke, id: newId() }
    expect(await json(await saveBoard(learner.cookie, items, 0, [note]))).toEqual({ revision: 1 })
    // A second first save, as from another tab, conflicts: the browser reads the board again and makes its change on it.
    expect(await json(await saveBoard(learner.cookie, items, 0, [ink]), 409)).toEqual({ error: 'board_changed' })
    expect(await json(await saveBoard(learner.cookie, items, 1, [ink]))).toEqual({ revision: 2 })
    expect((await json(await as(learner)(lecturePath))).board).toEqual({ id: first, content: { revision: 2, items: [note, ink], nextCursor: null } })
    expect((await json(await as(learner)(board))).details).toEqual({ ...summary, learningId, learningTitle: 'Foundations', lectureId, mistakes: false })

    // A lecture's board appears with its lecture: not among the learner's boards, nor counted against their limit. It is
    // not renamed or deleted on its own.
    await expectStatus(create(newId(), reader), 200)
    await env.DB.batch(Array.from({ length: 50 }, () =>
      env.DB.prepare("INSERT INTO learning_boards (id, user_id, learning_id, title) VALUES (?, ?, ?, 'Filler')").bind(newId(), reader.id, learningId)))
    expect((await json(await as(reader)(learningPath))).learning.boards).toHaveLength(50)
    const readerBoard = (await json(await as(reader)(lecturePath))).board.id
    expect((await as(reader)(`${learningPath}/boards/${readerBoard}`, 'PATCH', { title: 'Renamed', goal: '', detailsRevision: 0 })).status).toBe(404)
    expect((await as(reader)(`${learningPath}/boards/${readerBoard}`, 'DELETE')).status).toBe(404)

    // Each learner has their own board on the lecture, and never reads or writes another's.
    expect((await json(await as(peer)(lecturePath))).board).toBeNull()
    for (const [method, body] of [['GET'], ['PUT', { revision: 2, put: [], remove: [note.id] }]] as const) {
      expect((await as(peer)(items, method, body)).status).toBe(404)
    }
    expect((await json(await as(learner)(lecturePath))).board.content.items).toEqual([note, ink])
    // Someone who cannot read the lecture has no board on it.
    const outsider = await signedIn('board-outsider', { permissions: ['learning.view'] })
    expect(await json(await as(outsider)(`${learningPath}/boards/${newId()}`, 'PUT', { lectureId }), 404)).toEqual({ error: 'not_found' })
    expect((await as(outsider)(items)).status).toBe(404)
  })

  it('take valid board items, highlighter strokes only, in saves within their body limit', async () => {
    const { reader, lectureId, learningPath, lecturePath, as } = await fixture()
    const board = newId()
    await expectStatus(as(reader)(`${learningPath}/boards/${board}`, 'PUT', { lectureId }), 200)
    let revision = 0
    const save = async (items: object[]) => {
      const response = await saveBoard(reader.cookie, `${learningPath}/boards/${board}/items`, revision, items)
      if (response.ok) revision += 1
      return response
    }
    const highlighted = { ...stroke, id: newId(), highlighter: true }
    expect(await json(await save([highlighted]))).toEqual({ revision: 1 })
    for (const item of [
      { ...lectureNote('Highlighted note'), highlighter: true },
      { ...stroke, id: newId(), kind: 'line', highlighter: true },
      { ...stroke, id: newId(), highlighter: false },
      { id: newId(), kind: 'note', anchor: 'title', text: 'An anchored lesson note' },
      { ...lectureNote('x'.repeat(boardObjectLimits.textChars + 1)) },
      { ...stroke, id: newId(), points: [0, 0, 1] },
      { ...lectureNote('Evidence is the Worker\'s to write'), evidence: [] },
    ]) expect((await save([item])).status, JSON.stringify(item)).toBe(400)
    // One item changed twice in a save is refused, as is a save past its body limit, which the browser splits instead.
    expect((await saveBoard(reader.cookie, `${learningPath}/boards/${board}/items`, revision, [highlighted], [highlighted.id])).status).toBe(400)
    const notes = Array.from({ length: Math.ceil(requestBodyLimits.board / boardObjectLimits.textChars) }, () => lectureNote('x'.repeat(boardObjectLimits.textChars)))
    expect(await json(await save(notes), 413)).toEqual({ error: 'board_save_too_large', maxBytes: requestBodyLimits.board })
    expect((await json(await as(reader)(lecturePath))).board).toEqual({ id: board, content: { revision: 1, items: [highlighted], nextCursor: null } })
  })
})
