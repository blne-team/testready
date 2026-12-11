import { seedModelProfile } from './helpers/ai'
import { createExecutionContext, createScheduledController, waitOnExecutionContext } from 'cloudflare:test'
import { env } from 'cloudflare:workers'
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { newId } from '@testready/shared'
import app from '../src/app'
import { passageFields, passageJoin, passageSearchJoin, learnerPassageSearchJoin, publicationFrom } from '../src/catalog/materials'
import { account, call, expectStatus, json, manage, sessionToken } from './helpers/api'
import { auditEvents, command, signedIn, sql, startAttempt, tokenDigest, grant, count } from './helpers/fixtures'
import { identityProvider } from './helpers/identity-provider'
import { author, learningFixture, scriptCanvasDrawing, sendTurn } from './helpers/learning'
import { askSearchTutor, explainPractice } from './helpers/tutor'


/** Every table that records an account in a `user_id` column. */
async function accountTables() {
  const { results } = await env.DB.prepare(`SELECT DISTINCT m.name FROM sqlite_master m, pragma_table_info(m.name) c
    WHERE m.type = 'table' AND c.name = 'user_id' ORDER BY m.name`).all<{ name: string }>()
  return results.map(row => row.name)
}

const rowsOf = async (id: string) => Object.fromEntries(await Promise.all((await accountTables()).map(async table =>
  [table, await count(`SELECT COUNT(*) AS count FROM ${table} WHERE user_id = ?`, id)] as const)))

beforeEach(() => seedModelProfile())

describe('account deletion', () => {
  it('removes everything the account owns and keeps other learners\' records', async () => {
    const fixture = await learningFixture()
    await fixture.publishAll()
    const { staff, reader, peer, readers, practice, lecturePath, learningPath, sessions, curated } = fixture
    // Another learner of the learning, whose records stay.
    await sql('INSERT INTO group_members (group_id, user_id) VALUES (?, ?)', readers, peer.id)
    await grant(reader.id, 'practice.view', 'practice.submit', 'practice.explain', 'learning.boards', 'learning.create', 'search.view', 'search.explain')

    const { path, attempt } = await startAttempt(reader.cookie, { slug: practice.resource, version: 1 })
    const questionId = attempt.currentQuestion.question.id
    await json(await command(reader.cookie, path, 0, { type: 'answer', questionId, option: 'A' }))
    await json(await explainPractice(reader.cookie, path, questionId))
    await askSearchTutor(reader.cookie)

    const note = { id: newId(), kind: 'note', x: 0, y: 0, width: 200, height: 120, text: 'Private note', color: 'amber' }
    await json(await call(`${lecturePath}/canvas`, { cookie: reader.cookie, method: 'PUT', body: { revision: null, items: [note] } }))
    await json(await call(`${lecturePath}/canvas`, { cookie: peer.cookie, method: 'PUT', body: { revision: null, items: [note] } }))
    await expectStatus(call(`${lecturePath}/progress`, { cookie: reader.cookie, method: 'PUT', body: { revision: 2, completed: true } }), 204)
    const [lectureSession, boardSession] = [newId(), newId()]
    await json(await sendTurn(`${sessions}/${lectureSession}`, reader.cookie, 'Summarise the method', { citedSections: [curated] }))

    const board = newId()
    const material = newId()
    const mine = (url: string, method?: string, body?: unknown) => call(url, { cookie: reader.cookie, method, body })
    await json(await mine(`${learningPath}/boards/${board}`, 'PUT', { title: 'Board' }))
    await expectStatus(mine(`${learningPath}/materials/${material}`, 'PUT', { title: 'Workbook', sections: [{ locator: 'Page 1', text: 'Notebookwinding text.' }] }), 200)
    scriptCanvasDrawing()
    await json(await sendTurn(`${sessions}/${boardSession}`, reader.cookie, 'Draw the winding', { items: [], session: { boardId: board } }))
    const ownLearning = newId()
    await expectStatus(author(reader.cookie, `/learnings/${ownLearning}`, 'PUT', { collectionId: practice.collection, title: 'Mine', description: '', references: [], revision: null, owned: true }), 200)

    const before = await rowsOf(reader.id)
    for (const table of ['account_permissions', 'passkeys', 'sessions', 'group_members', 'lecture_boards', 'lecture_progress',
      'practice_attempts', 'practice_answers', 'tutor_turns', 'tutor_runs', 'learning_boards', 'learner_materials',
      'learning_sessions', 'tutor_canvas_outputs']) expect(before[table], table).toBeGreaterThan(0)
    const sessionDigest = await tokenDigest(sessionToken(reader.cookie))
    expect(await count('SELECT COUNT(*) AS count FROM tutor_turns WHERE session_digest = ?', sessionDigest)).toBeGreaterThan(0)
    const sessionTurns = () => count('SELECT COUNT(*) AS count FROM learning_session_turns WHERE session_id IN (?, ?)', lectureSession, boardSession)
    expect(await sessionTurns()).toBe(2)
    const peerRows = await rowsOf(peer.id)

    expect((await manage(peer.cookie, `/accounts/${reader.id}`, 'DELETE')).status).toBe(403)
    await expectStatus(manage(staff.cookie, `/accounts/${reader.id}`, 'DELETE'), 204)

    expect(Object.values(await rowsOf(reader.id)).every(rows => rows === 0), JSON.stringify(await rowsOf(reader.id))).toBe(true)
    expect(await count('SELECT COUNT(*) AS count FROM users WHERE id = ?', reader.id)).toBe(0)
    expect(await count('SELECT COUNT(*) AS count FROM tutor_turns WHERE session_digest = ?', sessionDigest)).toBe(0)
    expect(await count('SELECT COUNT(*) AS count FROM learner_material_passages WHERE material_id = ?', material)).toBe(0)
    expect(await sessionTurns()).toBe(0)
    expect(await count('SELECT COUNT(*) AS count FROM learnings WHERE id = ?', ownLearning)).toBe(0)
    expect(await count('SELECT COUNT(*) AS count FROM learnings WHERE id = ?', fixture.learningId)).toBe(1)
    // The search index still matches its passages, so no deleted text stays searchable.
    await sql("INSERT INTO learner_material_search (learner_material_search) VALUES ('integrity-check')")
    expect(await count("SELECT COUNT(*) AS count FROM learner_material_search WHERE learner_material_search MATCH 'notebookwinding'")).toBe(0)
    expect(await rowsOf(peer.id)).toEqual(peerRows)
    expect(await account(reader.cookie)).toBeNull()
    expect((await auditEvents(staff.cookie))[0]).toMatchObject({ action: 'account.deleted', targetId: reader.id })
  })

  it('is for the owner, and never deletes an owner or the actor', async () => {
    const staff = await signedIn('owner', { role: 'owner' })
    const other = await signedIn('second-owner', { role: 'owner' })
    const manager = await signedIn('manager', { role: 'manager', management: ['accounts.read', 'accounts.status.write'] })
    const learner = await signedIn('learner')
    expect((await manage(manager.cookie, `/accounts/${learner.id}`, 'DELETE')).status).toBe(403)
    await expectStatus(manage(manager.cookie, `/accounts/${learner.id}/status`, 'PUT', { suspended: true }), 204)
    const email = `manager-${newId()}@testready.example`
    await sql('UPDATE users SET email = ? WHERE id = ?', email, manager.id)
    expect(await json(await manage(staff.cookie, `/accounts/${staff.id}`, 'DELETE'), 409)).toEqual({ error: 'cannot_delete_account' })
    expect(await json(await manage(staff.cookie, `/accounts/${other.id}`, 'DELETE'), 409)).toEqual({ error: 'cannot_delete_account' })
    expect(await json(await manage(staff.cookie, `/accounts/${newId()}`, 'DELETE'), 404)).toEqual({ error: 'not_found' })
    await expectStatus(manage(staff.cookie, `/accounts/${manager.id}`, 'DELETE'), 204)
    expect(await account(manager.cookie)).toBeNull()
    expect(await count("SELECT COUNT(*) AS count FROM management_grants WHERE user_id = ?", manager.id)).toBe(0)
    expect(await count("SELECT COUNT(*) AS count FROM manager_audit WHERE action = 'account.deleted' AND actor_id = ?", staff.id)).toBe(1)
    // The log keeps who the account was, and still names it on what it did before.
    const [deleted, suspended] = await auditEvents(staff.cookie)
    expect(deleted).toMatchObject({ action: 'account.deleted', targetId: manager.id, targetEmail: email, detail: { email, role: 'manager' } })
    expect(suspended).toMatchObject({ action: 'account.suspended', actorId: manager.id, actorEmail: email, targetId: learner.id })
  })
})

describe('scheduled cleanup', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  async function runScheduled() {
    const context = createExecutionContext()
    await app.scheduled!(createScheduledController({ cron: '0 3 * * *', scheduledTime: Date.now() }), env, context)
    await waitOnExecutionContext(context)
  }

  it('removes expired records and unused media, and runs every task when one fails', async () => {
    const hour = 60 * 60 * 1000
    const now = Date.now()
    const learner = await signedIn('learner')
    await identityProvider.offer()
    const [browser, state, oldRun, recentRun] = [newId(), newId(), newId(), newId()]
    await env.DB.batch([
      env.DB.prepare('INSERT INTO sessions (token_digest, user_id, expires_at) VALUES (?, ?, ?)').bind('expired-session', learner.id, now - hour),
      env.DB.prepare('INSERT INTO sessions (token_digest, user_id, expires_at) VALUES (?, ?, ?)').bind('lasting-session', learner.id, now + 100 * hour),
      env.DB.prepare("INSERT INTO login_challenges (browser_digest, challenge, expires_at) VALUES (?, 'challenge', ?)").bind(browser, now - hour),
      env.DB.prepare("INSERT INTO account_links (token_digest, user_id, created_at, expires_at) VALUES ('expired-link', ?, ?, ?)").bind(learner.id, now - 2 * hour, now - hour),
      env.DB.prepare(`INSERT INTO provider_sign_ins (state_digest, browser_digest, provider, purpose, nonce, verifier, return_to, expires_at)
        VALUES (?, ?, ?, 'sign_in', 'nonce', 'verifier', '/', ?)`).bind(state, browser, identityProvider.id, now - hour),
      env.DB.prepare("INSERT INTO tutor_runs (id, user_id, kind, locale, started_at) VALUES (?, ?, 'search', 'en', ?)").bind(oldRun, learner.id, now - 400 * 24 * hour),
      env.DB.prepare("INSERT INTO tutor_runs (id, user_id, kind, locale, started_at) VALUES (?, ?, 'search', 'en', ?)").bind(recentRun, learner.id, now),
      env.DB.prepare(`INSERT INTO tutor_turns (id, user_id, kind, session_digest, scope, conversation_id, position, expires_at, context, open)
        VALUES (?1, ?2, 'search', 'lasting-session', 'search', ?1, 0, ?3, '{}', 1)`).bind(recentRun, learner.id, now - hour),
      env.DB.prepare(`INSERT INTO tutor_canvas_outputs (id, user_id, kind, canvas_id, expires_at, evidence, draft, note_items)
        VALUES ('unsaved', ?1, 'lecture', 'lecture', ?2, '[]', '{}', NULL), ('saved', ?1, 'lecture', 'lecture', ?2, '[]', '{}', '[]')`).bind(learner.id, now - hour),
    ])
    const lecture = newId()
    const media = newId()
    await env.DB.batch([
      env.DB.prepare("INSERT INTO collections (id, title, audience) VALUES ('media-collection', 'Media', 'signed_in')"),
      env.DB.prepare("INSERT INTO learnings (id, collection_id, draft) VALUES ('media-learning', 'media-collection', '{}')"),
      env.DB.prepare("INSERT INTO learning_modules (id, learning_id, draft) VALUES ('media-module', 'media-learning', '{}')"),
      env.DB.prepare("INSERT INTO learning_lectures (id, learning_id, module_id, draft) VALUES (?, 'media-learning', 'media-module', json_object('media', json_object('id', ?)))")
        .bind(lecture, media),
    ])
    await env.LECTURE_RECORDINGS.put(`${lecture}/${media}`, 'used recording')
    await env.LECTURE_RECORDINGS.put(`${lecture}/${newId()}`, 'abandoned upload')
    await sql("CREATE TRIGGER keep_canvas_outputs BEFORE DELETE ON tutor_canvas_outputs BEGIN SELECT RAISE(ABORT, 'cleanup failure'); END")
    onTestFinished(async () => { await sql('DROP TRIGGER keep_canvas_outputs') })
    const failures = vi.spyOn(console, 'error').mockImplementation(() => {})

    await runScheduled()
    // Recent uploads wait a day for the draft that claims them.
    const recordings = async () => (await env.LECTURE_RECORDINGS.list({ prefix: `${lecture}/` })).objects.map(object => object.key)
    expect(await recordings()).toHaveLength(2)
    vi.spyOn(Date, 'now').mockReturnValue(now + 25 * hour)
    await runScheduled()

    expect(await recordings()).toEqual([`${lecture}/${media}`])
    expect(await count("SELECT COUNT(*) AS count FROM sessions WHERE token_digest = 'expired-session'")).toBe(0)
    expect(await count('SELECT COUNT(*) AS count FROM login_challenges WHERE browser_digest = ?', browser)).toBe(0)
    expect(await count('SELECT COUNT(*) AS count FROM account_links WHERE user_id = ?', learner.id)).toBe(0)
    expect(await count('SELECT COUNT(*) AS count FROM provider_sign_ins WHERE state_digest = ?', state)).toBe(0)
    expect((await env.DB.prepare('SELECT id FROM tutor_runs WHERE user_id = ?').bind(learner.id).all()).results).toEqual([{ id: recentRun }])
    expect(await count('SELECT COUNT(*) AS count FROM tutor_turns WHERE user_id = ?', learner.id)).toBe(0)
    expect(await count('SELECT COUNT(*) AS count FROM tutor_canvas_outputs WHERE user_id = ?', learner.id)).toBe(2)
    expect(failures).toHaveBeenCalledWith('TestReady cleanup failed', expect.objectContaining({ task: 'canvasOutputs' }))
    expect(failures.mock.calls.every(([, detail]) => (detail as { task: string }).task === 'canvasOutputs')).toBe(true)
  })
})

describe('query plans', () => {
  const plan = async (query: string) => (await env.DB.prepare(`EXPLAIN QUERY PLAN ${query}`).all<{ detail: string }>()).results.map(row => row.detail)

  it('find passages through the full-text index and look them up by key', async () => {
    const published = await plan(`SELECT ${passageFields} ${publicationFrom} ${passageJoin} ${passageSearchJoin}
      WHERE study_material_search MATCH 'winding' ORDER BY bm25(study_material_search)`)
    expect(published).toContainEqual(expect.stringMatching(/VIRTUAL TABLE INDEX/))
    expect(published.join('\n')).not.toMatch(/SCAN s\b/)
    const cited = await plan(`SELECT ${passageFields} ${publicationFrom} ${passageJoin} WHERE m.id = 'material' AND s.position = 0`)
    expect(cited.join('\n')).not.toMatch(/SCAN/)
    const assigned = await plan(`SELECT MIN(position) FROM study_material_passages WHERE material_id = 'm' AND revision = 0 AND section_id = 's'`)
    expect(assigned.join('\n')).toMatch(/USING (COVERING )?INDEX study_material_passages_section/)
    const own = await plan(`SELECT s.body FROM learner_materials m JOIN learner_material_passages s ON s.material_id = m.id
      ${learnerPassageSearchJoin} WHERE m.id = 'material' AND learner_material_search MATCH 'winding'`)
    expect(own.join('\n')).not.toMatch(/SCAN (?!learner_material_search VIRTUAL TABLE)/)
  })

  it('use an index for every lookup by a referencing column', async () => {
    const lookups = [
      ['learning_sessions', 'board_id'], ['learning_sessions', 'lecture_id'], ['learning_sessions', 'learning_id'], ['lecture_boards', 'lecture_id'],
      ['lecture_progress', 'lecture_id'], ['learning_boards', 'learning_id'], ['learner_materials', 'learning_id'], ['learnings', 'owner_id'],
      ['learnings', 'collection_id'], ['learning_lectures', 'module_id'], ['learning_lectures', 'learning_id'], ['practice_attempts', 'lecture_id'],
      ['collection_groups', 'group_id'],
      ['tutor_runs', 'user_id'], ['tutor_turns', 'user_id'], ['tutor_turns', 'expires_at'], ['tutor_turns', 'session_digest'],
    ]
    for (const [table, column] of lookups) {
      expect((await plan(`SELECT 1 FROM ${table} WHERE ${column} = 'value'`)).join('\n'), `${table}.${column}`).toMatch(/USING (COVERING )?INDEX/)
    }
  })
})
