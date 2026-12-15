import { seedModelProfile } from './helpers/ai'
import { addOwnMaterial } from './helpers/materials'
import { createScheduledController } from 'cloudflare:test'
import { env } from 'cloudflare:workers'
import { afterEach, beforeAll, describe, expect, it, onTestFinished, vi } from 'vitest'
import { aiTraceRetentionLimits, dayMs, hourMs, newId, storedFileLimits } from '@testready/shared'
import app from '../src/app'
import { passageFields, passageJoin, passageSearchJoin } from '../src/catalog/materials'
import { account, addPasskey, call, expectStatus, json, manage } from './helpers/api'
import {
  auditEvents, command, signedIn, sql, startAttempt, grant, count, choose,
} from './helpers/fixtures'
import { identityProvider } from './helpers/identity-provider'
import { author, learningFixture, scriptBoardDrawing } from './helpers/learning'
import { askSearchTutor, askTutor, explainPractice } from './helpers/tutor'


/** Every table that records an account in a `user_id` column. */
async function accountTables() {
  const { results } = await env.DB.prepare(`SELECT DISTINCT m.name FROM sqlite_master m, pragma_table_info(m.name) c
    WHERE m.type = 'table' AND c.name = 'user_id' ORDER BY m.name`).all<{ name: string }>()
  return results.map(row => row.name)
}

const rowsOf = async (id: string) => Object.fromEntries(await Promise.all((await accountTables()).map(async table =>
  [table, await count(`SELECT COUNT(*) AS count FROM ${table} WHERE user_id = ?`, id)] as const)))

beforeAll(() => seedModelProfile())

describe('account deletion', () => {
  it('removes everything the account owns and keeps other learners\' records', async () => {
    const fixture = await learningFixture()
    await fixture.publishAll()
    const { staff, reader, peer, readers, practice, lecturePath, learningPath, learningId } = fixture
    // Another learner of the learning, whose records stay.
    await sql('INSERT INTO group_members (group_id, user_id) VALUES (?, ?)', readers, peer.id)
    await grant(reader.id, 'practice.view', 'practice.submit', 'practice.answers', 'practice.explain', 'learning.boards', 'learning.create', 'search.view', 'search.explain')

    const { path, attempt } = await startAttempt(reader.cookie, { slug: practice.slug, version: 1 })
    const questionId = attempt.currentQuestion.question.id
    await json(await command(reader.cookie, path, 0, { type: 'answer', questionId, response: choose('A') }))
    await json(await explainPractice(reader.cookie, path, questionId))
    await askSearchTutor(reader.cookie)

    const note = { id: newId(), kind: 'note', box: { x: 0, y: 0, width: 240, height: 156 }, text: 'Private note', color: 'yellow' }
    for (const account of [reader, peer]) {
      const lectureBoard = `${learningPath}/boards/${newId()}`
      await expectStatus(call(lectureBoard, { cookie: account.cookie, method: 'PUT', body: { lectureId: fixture.lectureId } }), 200)
      await expectStatus(call(`${lectureBoard}/items`, { cookie: account.cookie, method: 'PUT', body: { revision: 0, put: [note], remove: [] } }), 200)
    }
    await expectStatus(call(`${lecturePath}/progress`, { cookie: reader.cookie, method: 'PUT', body: { revision: 1, step: 2 } }), 204)
    await json(await call(`${lecturePath}/answers`, { cookie: reader.cookie, method: 'POST', body: { revision: 1, questionId: 'check', response: choose('B') } }))
    const [learningConversation, boardConversation] = [newId(), newId()]
    await json(await askTutor(reader.cookie, { kind: 'learning', question: 'Summarise the method', place: { learningId } }, learningConversation))

    const board = newId()
    const material = newId()
    const mine = (url: string, method?: string, body?: unknown) => call(url, { cookie: reader.cookie, method, body })
    await json(await mine(`${learningPath}/boards/${board}`, 'PUT', { title: 'Board' }))
    await expectStatus(addOwnMaterial(reader.cookie, learningPath, material, { title: 'Workbook', sections: [{ id: newId(), locator: 'Page 1', text: 'Notebookwinding text.', format: 'plain' }], file: null }), 200)
    scriptBoardDrawing()
    await json(await askTutor(reader.cookie, { kind: 'learning', question: 'Draw the winding', place: { learningId, boardId: board } }, boardConversation))
    const ownLearning = newId()
    await expectStatus(author(reader.cookie, `/learnings/${ownLearning}`, 'PUT', { collectionId: practice.collection, title: 'Mine', description: '', references: [], revision: null, owned: true }), 200)

    // A real sign-in method, so the deletion is seen removing it: the fixture's sessions are started without one.
    await expectStatus((await addPasskey(reader.cookie)).response!, 201)
    const before = await rowsOf(reader.id)
    for (const table of ['account_permissions', 'passkeys', 'sessions', 'group_members', 'lecture_progress',
      'attempts', 'attempt_answers', 'tutor_conversations', 'tutor_runs', 'learning_boards', 'materials',
      'tutor_proposals']) expect(before[table], table).toBeGreaterThan(0)
    // Search, Practice and two learning conversations.
    expect(before.tutor_conversations).toBe(4)
    expect(await count('SELECT COUNT(*) AS count FROM tutor_conversations WHERE session_digest = ?', reader.digest)).toBe(1)
    const learningTurns = () => count('SELECT COUNT(*) AS count FROM tutor_turns WHERE conversation_id IN (?, ?)', learningConversation, boardConversation)
    expect(await learningTurns()).toBe(2)
    const peerRows = await rowsOf(peer.id)

    expect((await manage(peer.cookie, `/accounts/${reader.id}`, 'DELETE')).status).toBe(403)
    await expectStatus(manage(staff.cookie, `/accounts/${reader.id}`, 'DELETE'), 204)

    expect(Object.values(await rowsOf(reader.id)).every(rows => rows === 0), JSON.stringify(await rowsOf(reader.id))).toBe(true)
    expect(await count('SELECT COUNT(*) AS count FROM users WHERE id = ?', reader.id)).toBe(0)
    expect(await count('SELECT COUNT(*) AS count FROM tutor_conversations WHERE session_digest = ?', reader.digest)).toBe(0)
    expect(await count('SELECT COUNT(*) AS count FROM material_passages WHERE material_id = ?', material)).toBe(0)
    expect(await learningTurns()).toBe(0)
    expect(await count('SELECT COUNT(*) AS count FROM learnings WHERE id = ?', ownLearning)).toBe(0)
    expect(await count('SELECT COUNT(*) AS count FROM learnings WHERE id = ?', fixture.learningId)).toBe(1)
    // The search index still matches its passages, so no deleted text stays searchable.
    await sql("INSERT INTO material_search (material_search) VALUES ('integrity-check')")
    expect(await count("SELECT COUNT(*) AS count FROM material_search WHERE material_search MATCH 'notebookwinding'")).toBe(0)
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

  const runScheduled = () => app.scheduled!(createScheduledController({ cron: '0 3 * * *', scheduledTime: Date.now() }), env)

  it('removes expired records and unused media, and runs every task when one fails', async () => {
    const now = Date.now()
    const learner = await signedIn('learner')
    await identityProvider.offer()
    const [browser, state, oldRun, recentRun] = [newId(), newId(), newId(), newId()]
    await env.DB.batch([
      env.DB.prepare('INSERT INTO sessions (token_digest, user_id, expires_at) VALUES (?, ?, ?)').bind('expired-session', learner.id, now - hourMs),
      env.DB.prepare('INSERT INTO sessions (token_digest, user_id, expires_at) VALUES (?, ?, ?)').bind('lasting-session', learner.id, now + dayMs),
      env.DB.prepare("INSERT INTO login_challenges (browser_digest, challenge, expires_at) VALUES (?, 'challenge', ?)").bind(browser, now - hourMs),
      env.DB.prepare("INSERT INTO account_links (token_digest, user_id, created_at, expires_at) VALUES ('expired-link', ?, ?, ?)").bind(learner.id, now - 2 * hourMs, now - hourMs),
      env.DB.prepare(`INSERT INTO provider_sign_ins (state_digest, browser_digest, provider, purpose, nonce, verifier, return_to, expires_at)
        VALUES (?, ?, ?, 'sign_in', 'nonce', 'verifier', '/', ?)`).bind(state, browser, identityProvider.id, now - hourMs),
      env.DB.prepare("INSERT INTO tutor_runs (id, user_id, kind, locale, started_at) VALUES (?, ?, 'search', 'en', ?)").bind(oldRun, learner.id, now - (aiTraceRetentionLimits.maxDays + 1) * dayMs),
      env.DB.prepare("INSERT INTO tutor_runs (id, user_id, kind, locale, started_at) VALUES (?, ?, 'search', 'en', ?)").bind(recentRun, learner.id, now),
    ])
    const lecture = newId()
    const [kept, abandoned] = [(newId() + newId()).replaceAll('-', ''), (newId() + newId()).replaceAll('-', '')]
    const said = 'Narration this lecture still says.'
    await env.DB.batch([
      env.DB.prepare("INSERT INTO collections (id, title, audience) VALUES ('media-collection', 'Media', 'signed_in')"),
      env.DB.prepare("INSERT INTO learnings (id, collection_id, draft) VALUES ('media-learning', 'media-collection', '{}')"),
      env.DB.prepare("INSERT INTO learning_modules (id, learning_id, draft) VALUES ('media-module', 'media-learning', '{}')"),
      env.DB.prepare(`INSERT INTO learning_lectures (id, learning_id, module_id, draft) VALUES (?1, 'media-learning', 'media-module',
        json_object('lesson', json_object('version', 1, 'lang', 'en')))`).bind(lecture),
      env.DB.prepare(`INSERT INTO lecture_pages (lecture_id, copy, id, position, page)
        VALUES (?1, 'draft', 'p1', 0, json_object('id', 'p1', 'steps', json_array(json_object('say', ?2))))`).bind(lecture, said),
      env.DB.prepare("INSERT INTO stored_files (key, kind, bytes, created_at) VALUES (?, 'narration_clip', 1, ?)").bind(kept, now),
      env.DB.prepare('INSERT INTO lecture_narration (lecture_id, clip, said) VALUES (?, ?, ?)').bind(lecture, kept, said),
      env.DB.prepare("INSERT INTO learning_boards (id, user_id, learning_id, title) VALUES ('cleanup-board', ?, 'media-learning', 'Board')").bind(learner.id),
    ])
    // A Search conversation past its continuity, and a tutor proposal past its expiry, whose task fails below.
    await env.DB.batch([
      env.DB.prepare(`INSERT INTO tutor_conversations (id, user_id, kind, session_digest, title, updated_at, expires_at)
        VALUES ('expired-search', ?, 'search', 'lasting-session', 'Question', ?, ?)`).bind(learner.id, now, now - hourMs),
      env.DB.prepare(`INSERT INTO tutor_proposals (id, user_id, board_id, expires_at, turn_id, evidence, draft)
        VALUES ('expired', ?, 'cleanup-board', ?, NULL, '[]', '{}')`).bind(learner.id, now - hourMs),
    ])
    await env.FILES.put(kept, 'claimed narration')
    await env.FILES.put(abandoned, 'unclaimed narration')
    await sql("CREATE TRIGGER keep_proposals BEFORE DELETE ON tutor_proposals BEGIN SELECT RAISE(ABORT, 'cleanup failure'); END")
    onTestFinished(async () => { await sql('DROP TRIGGER keep_proposals') })
    const failures = vi.spyOn(console, 'error').mockImplementation(() => {})

    // Past the clips' claim window. The run fails because one task did, after every task has run.
    vi.spyOn(Date, 'now').mockReturnValue(now + storedFileLimits.claimMs + hourMs)
    await expect(runScheduled()).rejects.toThrow(AggregateError)

    const clips = (await env.FILES.list()).objects.map(object => object.key).filter(key => key === kept || key === abandoned)
    expect(clips).toEqual([kept])
    expect(await count("SELECT COUNT(*) AS count FROM sessions WHERE token_digest = 'expired-session'")).toBe(0)
    expect(await count('SELECT COUNT(*) AS count FROM login_challenges WHERE browser_digest = ?', browser)).toBe(0)
    expect(await count('SELECT COUNT(*) AS count FROM account_links WHERE user_id = ?', learner.id)).toBe(0)
    expect(await count('SELECT COUNT(*) AS count FROM provider_sign_ins WHERE state_digest = ?', state)).toBe(0)
    // What each kind keeps is the tutor conversations' own test: here, that the tutor records' task ran.
    expect((await env.DB.prepare('SELECT id FROM tutor_runs WHERE user_id = ?').bind(learner.id).all()).results).toEqual([{ id: recentRun }])
    expect(await count('SELECT COUNT(*) AS count FROM tutor_conversations WHERE user_id = ?', learner.id)).toBe(0)
    expect(await count('SELECT COUNT(*) AS count FROM tutor_proposals WHERE user_id = ?', learner.id)).toBe(1)
    expect(failures).toHaveBeenCalledWith('TestReady cleanup failed', expect.objectContaining({ task: 'proposals' }))
    expect(failures.mock.calls.every(([, detail]) => (detail as { task: string }).task === 'proposals')).toBe(true)
  })
})

describe('query plans', () => {
  const plan = async (query: string) => (await env.DB.prepare(`EXPLAIN QUERY PLAN ${query}`).all<{ detail: string }>()).results.map(row => row.detail)

  it('find passages through the full-text index and look them up by key', async () => {
    const found = await plan(`SELECT ${passageFields} FROM materials m ${passageJoin} ${passageSearchJoin}
      WHERE material_search MATCH 'winding' ORDER BY bm25(material_search)`)
    expect(found).toContainEqual(expect.stringMatching(/VIRTUAL TABLE INDEX/))
    expect(found.join('\n')).not.toMatch(/SCAN (?!material_search VIRTUAL TABLE)/)
    const cited = await plan(`SELECT ${passageFields} FROM materials m ${passageJoin} WHERE m.id = 'material' AND s.position = 0`)
    expect(cited.join('\n')).not.toMatch(/SCAN/)
    const assigned = await plan(`SELECT MIN(position) FROM material_passages WHERE material_id = 'm' AND revision = 0 AND section_id = 's'`)
    expect(assigned.join('\n')).toMatch(/USING (COVERING )?INDEX material_passages_section/)
  })

  it('use an index for every lookup by a referencing key', async () => {
    // Every foreign key of a table that holds more than its one settings row, with all its columns.
    const { results: keys } = await env.DB.prepare(`SELECT m.name AS "table", json_group_array(f."from") AS columns
      FROM sqlite_master m, pragma_foreign_key_list(m.name) f WHERE m.type = 'table' AND m.sql NOT LIKE '%CHECK (id = 1)%'
      GROUP BY m.name, f.id ORDER BY 1, 2`).all<{ table: string; columns: string }>()
    // Beside them, the cleanup finds expired conversations by their expiry.
    const lookups = [...keys.map(key => ({ table: key.table, columns: JSON.parse(key.columns) as string[] })),
      { table: 'tutor_conversations', columns: ['expires_at'] }]
    const unindexed = []
    for (const { table, columns } of lookups) {
      const where = columns.map(column => `${column} = 'value'`).join(' AND ')
      if ((await plan(`SELECT 1 FROM ${table} WHERE ${where}`)).some(step => /\bSCAN\b/.test(step))) unindexed.push(`${table}(${columns.join(', ')})`)
    }
    // A deletion that cascades through an unindexed foreign key would scan the table.
    expect(unindexed).toEqual([])
  })
})
