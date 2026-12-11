import { seedModelProfile } from './helpers/ai'
import { env } from 'cloudflare:workers'
import { beforeEach, describe, expect, it } from 'vitest'
import { learningExportLimits, learningSessionLimits, newId } from '@testready/shared'
import { exportLearning } from '../src/learning/export'
import { LearningSessionRepository } from '../src/learning/session-repository'
import type { RequestContext } from '../src/platform/http'
import { api, call, expectStatus, json } from './helpers/api'
import { sql, type TestAccount, grant, count } from './helpers/fixtures'
import { simpleDeck } from './helpers/decks'
import { author, learningFixture } from './helpers/learning'


/** A request context for a repository, as the account's own signed-in request would build it. */
function requestOf(account: TestAccount, DB = env.DB) {
  const raw = new Request('https://testready.example/', { headers: { Cookie: account.cookie } })
  return { env: { ...env, DB }, req: { raw }, get: (key: string) => key === 'actor' ? { id: account.id } : undefined } as unknown as RequestContext
}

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

/** Inserts a study session the learner already has in a learning. */
const savedSession = (userId: string, learningId: string, id = newId()) =>
  sql("INSERT INTO learning_sessions (id, user_id, learning_id, title, goal, updated_at) VALUES (?, ?, ?, 'Saved chat', '', ?)", id, userId, learningId, Date.now())
    .then(() => id)

beforeEach(() => seedModelProfile('openai/gpt-4o', 'openrouter'))

describe('learning sessions after access changes', () => {
  it('can still be deleted by their owner once the learning is withdrawn', async () => {
    const { reader, peer, staff, learningId, sessions, author: staffAuthor } = await fixture()
    const id = await savedSession(reader.id, learningId)
    await expectStatus(staffAuthor(`/learnings/${learningId}`, 'PATCH', { action: 'withdraw', revision: 0 }), 200)
    expect((await call(`${sessions}/${id}`, { cookie: reader.cookie })).status).toBe(404)
    expect((await call(`${sessions}/${id}`, { cookie: peer.cookie, method: 'DELETE' })).status).toBe(404)
    expect((await call(`${sessions}/${id}`, { cookie: staff.cookie, method: 'DELETE' })).status).toBe(404)
    await expectStatus(call(`${sessions}/${id}`, { cookie: reader.cookie, method: 'DELETE' }), 204)
    expect(await count('SELECT COUNT(*) AS count FROM learning_sessions WHERE id = ?', id)).toBe(0)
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
    const note = { id: newId(), kind: 'note', x: 0, y: 0, width: 200, height: 100, text: 'Mine', color: 'amber' }
    const misplaced: [string, string?, unknown?][] = [
      [`${elsewhere}/lectures/${lectureId}`],
      [`${elsewhere}/lectures/${lectureId}/canvas`],
      [`${elsewhere}/lectures/${lectureId}/canvas`, 'PUT', { revision: null, items: [note] }],
      [`${elsewhere}/lectures/${lectureId}/progress`, 'PUT', { revision: 2, completed: true }],
      [`${elsewhere}/boards/${board}`],
      [`${elsewhere}/boards/${board}`, 'PATCH', { title: 'Moved', goal: '', detailsRevision: 0 }],
      [`${elsewhere}/boards/${board}/canvas`, 'PUT', { revision: 0, items: [note] }],
      [`${elsewhere}/boards/${board}`, 'DELETE'],
    ]
    for (const [path, method, body] of misplaced) expect([path, method, (await mine(path, method, body)).status]).toEqual([path, method, 404])
    expect((await json(await mine(`${learningPath}/boards/${board}`))).details.title).toBe('Board')
  })
})

describe('learning session lists', () => {
  it('page newest first by keyset and end with a full last page', async () => {
    const { reader, learningId, sessions } = await fixture()
    const size = learningSessionLimits.listPage
    const ids = Array.from({ length: size * 2 }, () => newId())
    // Each chat was last updated one millisecond after the one before it.
    await env.DB.batch(ids.map((id, index) => env.DB.prepare(`INSERT INTO learning_sessions (id, user_id, learning_id, title, goal, updated_at)
      VALUES (?, ?, ?, 'Saved chat', '', ?)`).bind(id, reader.id, learningId, 1000 + index)))
    const newestFirst = [...ids].reverse()
    const first = await json(await call(sessions, { cookie: reader.cookie }))
    expect(first.sessions.map((session: { id: string }) => session.id)).toEqual(newestFirst.slice(0, size))
    expect(first.nextCursor).toBe(`${1000 + size}:${ids[size]}`)
    const last = await json(await call(`${sessions}?cursor=${first.nextCursor}`, { cookie: reader.cookie }))
    expect(last.sessions.map((session: { id: string }) => session.id)).toEqual(newestFirst.slice(size))
    expect(last.nextCursor).toBeNull()
  })
})

describe('learning data export', () => {
  /** Saved chats of `reader` in the learning, and an export context that lists the queries it runs. */
  async function savedChats(count: number) {
    const { reader, learningId } = await fixture()
    await env.DB.batch(Array.from({ length: count }, () =>
      env.DB.prepare("INSERT INTO learning_sessions (id, user_id, learning_id, title, goal, updated_at) VALUES (?, ?, ?, 'Saved chat', '', 0)")
        .bind(newId(), reader.id, learningId)))
    const queries: string[] = []
    const context = requestOf(reader, {
      prepare(query: string) {
        queries.push(query)
        return env.DB.prepare(query)
      },
    } as D1Database)
    return { context, queries }
  }

  it('does not query later kinds when the current kind fills the page', async () => {
    const { context, queries } = await savedChats(learningExportLimits.page + 1)
    const page = await exportLearning(context, { kind: 'session', after: [''] })
    expect(page.records).toHaveLength(learningExportLimits.page)
    expect(page.records.every(record => record.kind === 'session')).toBe(true)
    expect(page.nextCursor).toMatch(/^session:/)
    expect(queries).toHaveLength(1)
  })

  it('ends with a full last page, without a cursor to an empty one', async () => {
    const { context } = await savedChats(learningExportLimits.page)
    const page = await exportLearning(context, { kind: 'session', after: [''] })
    expect(page.records).toHaveLength(learningExportLimits.page)
    expect(page.nextCursor).toBeNull()
  })

  it('pages through every kind of record by key, including own learnings and kept tutor canvas items', async () => {
    const { reader, peer, as, learningId, learningPath, lectureId, lecturePath, practice } = await fixture()
    await grant(reader.id, 'learning.create')
    const mine = as(reader)
    const own = { learning: newId(), module: newId(), lecture: newId() }
    await expectStatus(author(reader.cookie, `/learnings/${own.learning}`, 'PUT', { collectionId: practice.collection, title: 'My plan', description: 'For me', references: [], revision: null, owned: true }), 200)
    await expectStatus(author(reader.cookie, `/modules/${own.module}`, 'PUT', { learningId: own.learning, title: 'Week 1', description: '', revision: null }), 200)
    await json(await author(reader.cookie, `/lectures/${own.lecture}`, 'PUT', {
      learningId: own.learning, moduleId: own.module, title: 'Ratios', objectives: 'Read ratios.', references: [], links: [], practice: null, revision: null,
    }))
    const card = { id: newId(), kind: 'note', x: 0, y: 0, width: 200, height: 100, text: 'My lecture card', color: 'blue' }
    await json(await author(reader.cookie, `/lectures/${own.lecture}/canvas`, 'PUT', { revision: 0, items: [card] }))
    const deck = simpleDeck()
    await json(await author(reader.cookie, `/lectures/${own.lecture}/deck`, 'PUT', { revision: 1, deck }))

    const boards = Array.from({ length: 3 }, () => newId()).sort()
    for (const id of boards) await json(await mine(`${learningPath}/boards/${id}`, 'PUT', { title: `Board ${id}` }))
    await expectStatus(mine(`${learningPath}/materials/${newId()}`, 'PUT', { title: 'Workbook', sections: [{ locator: 'Page 1', text: 'Workbook text.' }] }), 200)
    const note = { id: newId(), kind: 'note', x: 0, y: 0, width: 200, height: 100, text: 'Layer note', color: 'amber' }
    await json(await mine(`${lecturePath}/canvas`, 'PUT', { revision: null, items: [note] }))
    await expectStatus(mine(`${lecturePath}/progress`, 'PUT', { revision: 2, completed: true }), 204)
    const answer = { slideId: newId(), questionId: practice.questions[0]!.id }
    await sql(`INSERT INTO lecture_quiz_answers (user_id, lecture_id, slide_id, release_id, question_id, selected, correct, ai_feedback, answered_at)
      SELECT ?, ?, ?, id, ?, 'A', 1, NULL, 5 FROM catalog_releases WHERE slug = ?`, reader.id, lectureId, answer.slideId, answer.questionId, practice.resource)
    const kept = { id: newId(), kind: 'note', x: 0, y: 0, width: 200, height: 100, text: 'Kept tutor note', color: 'amber' }
    await sql(`INSERT INTO tutor_canvas_outputs (id, user_id, kind, canvas_id, evidence, draft, note_items, note_revision)
      VALUES (?, ?, 'board', ?, '[]', '{}', ?, 1), (?, ?, 'lecture', ?, '[]', '{}', NULL, NULL)`,
    newId(), reader.id, boards[0], JSON.stringify([kept]), newId(), reader.id, lectureId)
    for (let index = 0; index < learningExportLimits.page; index++) await savedSession(reader.id, learningId)
    await savedSession(peer.id, learningId)

    const pages = []
    for (let cursor: string | null = null, page; cursor !== undefined;) {
      page = await json(await mine(`${api}/learning/export${cursor ? `?cursor=${cursor}` : ''}`))
      pages.push(page)
      expect(page.nextCursor).not.toBe(cursor)
      cursor = page.nextCursor ?? undefined
    }
    const records = pages.flatMap(page => page.records)
    expect(pages.slice(0, -1).every(page => page.records.length === learningExportLimits.page)).toBe(true)
    expect(records.map(record => record.kind)).toEqual([
      'learning', 'module', 'lecture', 'material', 'board', 'board', 'board', 'lecture_board', 'tutor_canvas', 'progress', 'quiz_answer',
      ...Array(learningExportLimits.page).fill('session'),
    ])
    // An own learning is exported whole, as its drafts with its guide.
    expect(records[0]).toEqual({ kind: 'learning', id: own.learning, collectionId: practice.collection, title: 'My plan', description: 'For me', references: [], guide: null })
    expect(records).toContainEqual({ kind: 'module', id: own.module, learningId: own.learning, title: 'Week 1', position: 1, description: '' })
    expect(records).toContainEqual({ kind: 'lecture', id: own.lecture, learningId: own.learning, moduleId: own.module, title: 'Ratios', position: 1,
      objectives: 'Read ratios.', references: [], links: [], practice: null, items: [card], deck })
    expect(records).toContainEqual({ kind: 'quiz_answer', lectureId, ...answer, selected: 'A', correct: true, aiFeedback: null, answeredAt: 5 })
    expect(records.filter(record => record.kind === 'board').map(record => record.id)).toEqual(boards)
    expect(records).toContainEqual({ kind: 'lecture_board', lectureId, items: [note] })
    expect(records).toContainEqual({ kind: 'progress', lectureId, revision: 2, completed: true })
    expect(records).toContainEqual(expect.objectContaining({ kind: 'tutor_canvas', canvas: 'board', canvasId: boards[0], notes: [kept], drawing: null }))
    expect(new Set(records.filter(record => record.kind === 'session').map(record => record.id)).size).toBe(learningExportLimits.page)

    for (const cursor of ['unknown:x', 'board', `session_question:${newId()}`, `board:${newId()}:extra`]) {
      expect((await mine(`${api}/learning/export?cursor=${cursor}`)).status, cursor).toBe(400)
    }
  })
})

describe('learner record caps', () => {
  it('limit study sessions per account across learnings', async () => {
    const { reader, peer, learningId } = await fixture()
    await env.DB.batch(Array.from({ length: learningSessionLimits.sessions }, (_, index) =>
      env.DB.prepare("INSERT INTO learning_sessions (id, user_id, learning_id, title, goal, updated_at) VALUES (?, ?, ?, 'Saved chat', '', ?)")
        .bind(newId(), reader.id, learningId, index)))
    const full = new LearningSessionRepository(requestOf(reader), learningId)
    const record = (repo: LearningSessionRepository, id: string) => repo.record(id, 0, newId(), {
      index: 1, question: 'First question', reply: { explanation: 'First answer' }, objects: [], evidence: [],
      sources: { citedSections: [], ownMaterials: [] }, revision: null, guideRevision: null, requestDigest: 'digest',
    }, { details: { goal: '' }, title: 'First question' })
    expect(await record(full, newId())).toBe(false)
    expect(await full.atSessionLimit()).toBe(true)
    expect(await count('SELECT COUNT(*) AS count FROM learning_sessions WHERE user_id = ?', reader.id)).toBe(learningSessionLimits.sessions)
    const other = new LearningSessionRepository(requestOf(peer), learningId)
    const id = newId()
    expect(await record(other, id)).toBe(true)
    expect(await other.find(id)).toMatchObject({ learningId, title: 'First question', lectureId: null, boardId: null })
  })
})

describe('tutor canvas output changes', () => {
  it('never apply another learner\'s tutor output to a lecture layer or a board', async () => {
    const { reader, peer, lectureId, lecturePath, learningPath, as } = await fixture()
    const readersOutput = newId()
    await sql(`INSERT INTO tutor_canvas_outputs (id, user_id, kind, canvas_id, lecture_revision, evidence, draft, expires_at)
      VALUES (?, ?, 'lecture', ?, 1, '[]', '{}', ?)`, readersOutput, reader.id, lectureId, Date.now() + 60_000)
    const peerCanvas = await json(await as(peer)(`${lecturePath}/canvas`, 'PUT', { revision: null, items: [] }))
    for (const [method, body] of [['PUT', { revision: peerCanvas.canvas.revision }], ['DELETE', { revision: peerCanvas.canvas.revision }]] as const) {
      const response = await as(peer)(`${lecturePath}/canvas/tutor/${readersOutput}/drawing`, method, body)
      expect([404, 409], method).toContain(response.status)
    }

    const board = newId()
    await json(await as(peer)(`${learningPath}/boards/${board}`, 'PUT', { title: 'Peer board' }))
    const boardOutput = newId()
    await sql(`INSERT INTO tutor_canvas_outputs (id, user_id, kind, canvas_id, evidence, draft, expires_at)
      VALUES (?, ?, 'board', ?, '[]', '{}', ?)`, boardOutput, reader.id, board, Date.now() + 60_000)
    const response = await as(peer)(`${learningPath}/boards/${board}/canvas/tutor/${boardOutput}/note`, 'PUT', { revision: 0, x: 0, y: 0 })
    expect([404, 409]).toContain(response.status)

    expect((await env.DB.prepare('SELECT note_items, drawing_items FROM tutor_canvas_outputs WHERE id IN (?, ?)').bind(readersOutput, boardOutput).all()).results)
      .toEqual([{ note_items: null, drawing_items: null }, { note_items: null, drawing_items: null }])
    expect((await json(await as(peer)(`${lecturePath}/canvas`))).canvas.tutorItems).toBeUndefined()
  })
})
