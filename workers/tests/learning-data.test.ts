import { env } from 'cloudflare:workers'
import { describe, expect, it } from 'vitest'
import { learningExportLimits, learningSessionLimits, personalLearningLimits } from '@testready/shared'
import { LearningSessionRepository } from '../src/learning/session-repository'
import type { RequestContext } from '../src/platform/http'
import { api, call, expectStatus, json } from './helpers/api'
import { sql, type TestAccount } from './helpers/fixtures'
import { learningFixture } from './helpers/learning'

const grant = (id: string, ...permissions: string[]) =>
  sql('INSERT INTO account_permissions (user_id, permission) SELECT ?, value FROM json_each(?)', id, JSON.stringify(permissions))
const count = async (query: string, ...args: unknown[]) => (await env.DB.prepare(query).bind(...args).first<number>('count'))!

/** A request context for a repository, as the account's own signed-in request would build it. */
function requestOf(account: TestAccount) {
  const raw = new Request('https://testready.example/', { headers: { Cookie: account.cookie } })
  return { env, req: { raw }, get: (key: string) => key === 'actor' ? { id: account.id } : undefined } as unknown as RequestContext
}

/** A published learning tree whose reader may also keep personal notebooks. */
async function fixture() {
  const learning = await learningFixture()
  await learning.publishAll()
  await grant(learning.reader.id, 'personal.use', 'personal.explain')
  await grant(learning.peer.id, 'personal.use', 'personal.explain')
  const notebook = (id: string = crypto.randomUUID()) => `${api}/learning/personal/spaces/${id}`
  const as = (account: TestAccount) => (url: string, method?: string, body?: unknown) => call(url, { cookie: account.cookie, method, body })
  return { ...learning, notebook, as }
}

/** Inserts a guided study session the learner already has in a space. */
const guidedSession = (userId: string, spaceId: string, id = crypto.randomUUID()) =>
  sql("INSERT INTO learning_sessions (id, user_id, guided_space_id, title, goal, updated_at) VALUES (?, ?, ?, 'Saved chat', '', ?)", id, userId, spaceId, Date.now())
    .then(() => id)

describe('learning sessions after access changes', () => {
  it('can still be deleted by their owner once the space is withdrawn', async () => {
    const { reader, peer, staff, spaceId, spacePath, space } = await fixture()
    const id = await guidedSession(reader.id, spaceId)
    await expectStatus(space(spaceId, 'PATCH', { action: 'withdraw', revision: 0 }), 204)
    expect((await call(`${spacePath}/sessions/${id}`, { cookie: reader.cookie })).status).toBe(404)
    expect((await call(`${spacePath}/sessions/${id}`, { cookie: peer.cookie, method: 'DELETE' })).status).toBe(404)
    expect((await call(`${spacePath}/sessions/${id}`, { cookie: staff.cookie, method: 'DELETE' })).status).toBe(404)
    await expectStatus(call(`${spacePath}/sessions/${id}`, { cookie: reader.cookie, method: 'DELETE' }), 204)
    expect(await count('SELECT COUNT(*) AS count FROM learning_sessions WHERE id = ?', id)).toBe(0)
  })
})

describe('learning data export', () => {
  it('pages through every kind of record by key, including topic links and kept tutor canvas items', async () => {
    const { reader, peer, spaceId: topicId, notebook, as, lessonId } = await fixture()
    const mine = as(reader)
    const spaces = Array.from({ length: 3 }, () => crypto.randomUUID()).sort()
    for (const id of spaces) await json(await mine(notebook(id), 'PUT', { title: `Notebook ${id}` }))
    const board = crypto.randomUUID()
    await json(await mine(`${notebook(spaces[0])}/canvases/${board}`, 'PUT', { title: 'Board' }))
    await expectStatus(mine(`${notebook(spaces[1])}/topics/${topicId}`, 'PUT'), 204)
    await expectStatus(mine(`${notebook(spaces[1])}/sources/${crypto.randomUUID()}`, 'PUT', {
      title: 'Workbook', sections: [{ locator: 'Page 1', text: 'Workbook text.' }],
    }), 204)
    const kept = { id: crypto.randomUUID(), kind: 'note', x: 0, y: 0, width: 200, height: 100, text: 'Kept tutor note', color: 'amber' }
    await sql(`INSERT INTO tutor_canvas_outputs (id, user_id, kind, canvas_id, evidence, draft, note_items, note_revision)
      VALUES (?, ?, 'personal', ?, '[]', '{}', ?, 1), (?, ?, 'lesson', ?, '[]', '{}', NULL, NULL)`,
    crypto.randomUUID(), reader.id, board, JSON.stringify([kept]), crypto.randomUUID(), reader.id, lessonId)
    for (let index = 0; index < learningExportLimits.page; index++) await guidedSession(reader.id, topicId)
    await guidedSession(peer.id, topicId)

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
      'space', 'space', 'space', 'topic', 'source', 'canvas', 'tutor_canvas',
      ...Array(learningExportLimits.page).fill('session'),
    ])
    expect(records.filter(record => record.kind === 'space').map(record => record.id)).toEqual(spaces)
    expect(records).toContainEqual({ kind: 'topic', spaceId: spaces[1], topicId })
    expect(records).toContainEqual(expect.objectContaining({ kind: 'tutor_canvas', canvas: 'personal', canvasId: board, notes: [kept], drawing: null }))
    expect(new Set(records.filter(record => record.kind === 'session').map(record => record.id)).size).toBe(learningExportLimits.page)

    for (const cursor of ['unknown:x', 'space', `session_question:${crypto.randomUUID()}`, `space:${crypto.randomUUID()}:extra`]) {
      expect((await mine(`${api}/learning/export?cursor=${cursor}`)).status, cursor).toBe(400)
    }
  })
})

describe('learner record caps', () => {
  it('limit notebooks per account and boards per notebook', async () => {
    const { reader, notebook, as } = await fixture()
    const mine = as(reader)
    const existing = crypto.randomUUID()
    await json(await mine(notebook(existing), 'PUT', { title: 'First notebook' }))
    await env.DB.batch(Array.from({ length: personalLearningLimits.spaces - 1 }, (_, index) =>
      env.DB.prepare("INSERT INTO personal_learning_spaces (id, user_id, title, created_at) VALUES (?, ?, 'Filler', ?)").bind(crypto.randomUUID(), reader.id, index)))
    expect(await json(await mine(notebook(), 'PUT', { title: 'One too many' }), 409)).toEqual({ error: 'space_limit' })
    expect((await json(await mine(notebook(existing), 'PUT', { title: 'First notebook' }))).space.id).toBe(existing)

    await env.DB.batch(Array.from({ length: personalLearningLimits.canvases }, (_, index) =>
      env.DB.prepare("INSERT INTO personal_learning_canvases (id, space_id, title, created_at) VALUES (?, ?, 'Board', ?)").bind(crypto.randomUUID(), existing, index)))
    expect(await json(await mine(`${notebook(existing)}/canvases/${crypto.randomUUID()}`, 'PUT', { title: 'One too many' }), 409))
      .toEqual({ error: 'canvas_limit' })
  })

  it('limit study sessions per account across spaces', async () => {
    const { reader, peer, spaceId, rootId } = await fixture()
    await env.DB.batch(Array.from({ length: learningSessionLimits.sessions }, (_, index) =>
      env.DB.prepare("INSERT INTO learning_sessions (id, user_id, guided_space_id, goal, updated_at) VALUES (?, ?, ?, '', ?)")
        .bind(crypto.randomUUID(), reader.id, index % 2 ? spaceId : rootId, index)))
    const full = new LearningSessionRepository(requestOf(reader), 'guided', spaceId)
    expect(await full.create(crypto.randomUUID(), { goal: '' })).toBeNull()
    expect(await full.atSessionLimit()).toBe(true)
    expect(await count('SELECT COUNT(*) AS count FROM learning_sessions WHERE user_id = ?', reader.id)).toBe(learningSessionLimits.sessions)
    const other = new LearningSessionRepository(requestOf(peer), 'guided', spaceId)
    expect(await other.create(crypto.randomUUID(), { goal: '' })).toMatchObject({ spaceId })
  })
})

describe('tutor canvas output changes', () => {
  it('never apply another learner\'s tutor output to a lesson canvas or a board', async () => {
    const { reader, peer, lessonId, lessonPath, notebook, as } = await fixture()
    const readersOutput = crypto.randomUUID()
    await sql(`INSERT INTO tutor_canvas_outputs (id, user_id, kind, canvas_id, lesson_revision, evidence, draft, expires_at)
      VALUES (?, ?, 'lesson', ?, 0, '[]', '{}', ?)`, readersOutput, reader.id, lessonId, Date.now() + 60_000)
    const peerCanvas = await json(await as(peer)(`${lessonPath}/canvas`, 'PUT', { revision: null, items: [] }))
    for (const [method, body] of [['PUT', { revision: peerCanvas.canvas.revision, x: 0, y: 0 }], ['DELETE', { revision: peerCanvas.canvas.revision }]] as const) {
      const response = await as(peer)(`${lessonPath}/canvas/tutor/${readersOutput}/drawing`, method, body)
      expect([404, 409], method).toContain(response.status)
    }

    const board = crypto.randomUUID()
    const space = notebook()
    await json(await as(peer)(space, 'PUT', { title: 'Peer notebook' }))
    await json(await as(peer)(`${space}/canvases/${board}`, 'PUT', { title: 'Peer board' }))
    const personalOutput = crypto.randomUUID()
    await sql(`INSERT INTO tutor_canvas_outputs (id, user_id, kind, canvas_id, evidence, draft, expires_at)
      VALUES (?, ?, 'personal', ?, '[]', '{}', ?)`, personalOutput, reader.id, board, Date.now() + 60_000)
    const response = await as(peer)(`${api}/learning/personal/canvases/${board}/tutor/${personalOutput}/note`, 'PUT', { revision: 0, x: 0, y: 0 })
    expect([404, 409]).toContain(response.status)

    expect((await env.DB.prepare('SELECT note_items, drawing_items FROM tutor_canvas_outputs').all()).results)
      .toEqual([{ note_items: null, drawing_items: null }, { note_items: null, drawing_items: null }])
    expect((await json(await as(peer)(`${lessonPath}/canvas`))).canvas.tutorItems).toBeUndefined()
  })
})
