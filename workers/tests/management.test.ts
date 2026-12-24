import { env } from 'cloudflare:workers'
import { beforeAll, describe, expect, it, onTestFinished, vi } from 'vitest'
import { newId, pageLimits, practiceSetBatch } from '@testready/shared'
import { ContentRepository } from '../src/management/content-repository'
import { seedModelProfile } from './helpers/ai'
import { api, call, expectStatus, json, manage } from './helpers/api'
import {
  accessRevision, auditActions, auditEvents, group, owner, publishedPractice, question, scopeOf, signedIn, sql,
  type TestAccount, unique, practiceSetSave } from './helpers/fixtures'
import { author } from './helpers/learning'
import { saveMaterial } from './helpers/materials'

const contentGrants = ['content.read', 'content.write', 'content.audience.write', 'content.publish']
const manager = (subject: string, management: string[] = []) => signedIn(subject, { role: 'manager', management })

const editPermissions = async (actor: TestAccount, id: string, permissions: string[], revision?: number) =>
  manage(actor.cookie, `/accounts/${id}/permissions`, 'PUT', { permissions, revision: revision ?? await accessRevision(id) })
const delegateGroup = async (actor: TestAccount, id: string, groupId: string, permissions: string[], revision?: number) =>
  manage(actor.cookie, `/accounts/${id}/group-delegations/${groupId}`, 'PUT', { permissions, revision: revision ?? await accessRevision(id) })
const suspend = (actor: TestAccount, id: string) => manage(actor.cookie, `/accounts/${id}/status`, 'PUT', { suspended: true })
const revokeSessions = (actor: TestAccount, id: string) => manage(actor.cookie, `/accounts/${id}/sessions`, 'DELETE')

beforeAll(() => seedModelProfile())

it('pages the initial manager directories and resolves a visible record beyond the first page by ID', async () => {
  const staff = await owner()
  const count = Math.max(pageLimits.managerCollections, pageLimits.managerGroups) + 2
  const collectionIds = Array.from({ length: count }, () => newId())
  const groupIds = Array.from({ length: count }, () => newId())
  const suffix = (index: number) => index.toString().padStart(3, '0')
  await env.DB.batch(collectionIds.map((id, index) =>
    env.DB.prepare("INSERT INTO collections (id, title, audience) VALUES (?, ?, 'signed_in')").bind(id, `Directory ${suffix(index)}`)))
  await env.DB.batch(groupIds.map((id, index) =>
    env.DB.prepare("INSERT INTO learner_groups (id, name, permissions) VALUES (?, ?, '[]')").bind(id, `Directory ${suffix(index)}`)))

  onTestFinished(() => env.DB.batch([
    env.DB.prepare('DELETE FROM collections WHERE id IN (SELECT value FROM json_each(?))').bind(JSON.stringify(collectionIds)),
    env.DB.prepare('DELETE FROM learner_groups WHERE id IN (SELECT value FROM json_each(?))').bind(JSON.stringify(groupIds)),
  ]).then(() => {}))
  const first = await json(await manage(staff.cookie, '/workspace'))
  expect(first.collections).toHaveLength(pageLimits.managerCollections)
  expect(first.groups).toHaveLength(pageLimits.managerGroups)
  for (const [key, ids, cursor] of [
    ['collections', collectionIds, first.collectionsCursor], ['groups', groupIds, first.groupsCursor],
  ] as const) {
    expect(cursor).toBeTruthy()
    const continuation = (await json(await manage(staff.cookie, `/${key}?cursor=${encodeURIComponent(cursor)}`)))[key]
    expect(first[key].map((row: { id: string }) => row.id)).not.toContain(ids.at(-1))
    expect(continuation).toContainEqual(expect.objectContaining({ id: ids.at(-1) }))
    expect((await json(await manage(staff.cookie, `/${key}?id=${ids.at(-1)}`)))[key]).toEqual([expect.objectContaining({ id: ids.at(-1) })])
  }
})

describe('staff read scopes', () => {
  it('separate reading, editing and publishing content and controlling accounts', async () => {
    const staff = await owner()
    const learner = await signedIn('alice')
    const practice = await publishedPractice(staff.cookie, [question()])
    const draft = practiceSetSave({ collectionId: practice.collection, title: 'Practice set', questions: practice.questions, revision: 0 })
    const editor = await manager('editor', ['accounts.read', 'content.read'])
    expect((await manage(editor.cookie, '/accounts')).status).toBe(200)
    expect((await manage(editor.cookie, '/audit')).status).toBe(403)
    expect((await suspend(editor, learner.id)).status).toBe(403)
    expect((await revokeSessions(editor, learner.id)).status).toBe(403)
    expect((await manage(editor.cookie, `/practice-sets/${practice.slug}`)).status).toBe(200)
    expect((await manage(learner.cookie, `/practice-sets/${practice.slug}`)).status).toBe(403)
    expect((await manage(editor.cookie, `/practice-sets/${practice.slug}`, 'PUT', draft)).status).toBe(403)
    expect((await manage(editor.cookie, `/practice-sets/${practice.slug}/publish`, 'POST', { revision: 0 })).status).toBe(403)

    await expectStatus(editPermissions(staff, editor.id, ['accounts.read', 'accounts.sessions.revoke', 'content.read', 'content.write']), 200)
    expect((await suspend(editor, learner.id)).status).toBe(403)
    await expectStatus(revokeSessions(editor, learner.id), 204)
    await expectStatus(manage(editor.cookie, `/practice-sets/${practice.slug}`, 'PUT', draft), 200)
    expect((await manage(editor.cookie, `/collections/${practice.collection}`, 'PATCH', { action: 'archive', revision: 1 })).status).toBe(403)
  })
})

describe('management writes', () => {
  it('answer the record as saved, so editors continue from its new revision without reading it again', async () => {
    const staff = await owner()
    const editor = await manager('saved-editor')
    const revision = await accessRevision(editor.id)
    expect(await json(await editPermissions(staff, editor.id, ['content.read'], revision))).toEqual({ accessRevision: revision + 1 })
    const groupId = await group(unique('Saved group'))
    expect(await json(await delegateGroup(staff, editor.id, groupId, ['groups.read'], revision + 1))).toEqual({ accessRevision: revision + 2 })
    expect(await json(await manage(staff.cookie, `/groups/${groupId}/permissions`, 'PUT', { permissions: ['practice.view'], revision: 0 })))
      .toEqual({ permissionRevision: 1 })

    const collection = newId()
    const created = await json(await manage(staff.cookie, `/collections/${collection}`, 'PUT', { title: 'Saved', audience: 'groups', groupIds: [groupId], revision: null }))
    expect(created).toEqual({ collection: { id: collection, title: 'Saved', audience: 'groups', groupIds: [groupId], revision: 0, status: 'draft', hasPublishedContent: false } })
    expect((await json(await manage(staff.cookie, '/workspace'))).collections).toContainEqual(created.collection)

    // The practice set comes back in the form it was stored in: words trimmed, option ids by letter and empty words dropped.
    const setId = newId()
    const saved = { id: newId(), item: { prompt: ' Which two? ', explanation: '', interaction: { kind: 'choice' as const, multiple: true, options: [
      { text: ' First ', correct: true, feedback: '' }, { text: 'Second' }, { text: 'Third', correct: true },
    ] } } }
    const { practiceSet: draft } = await json(await manage(staff.cookie, `/practice-sets/${setId}`, 'PUT', practiceSetSave({ collectionId: collection, title: 'Set', questions: [saved], revision: null })))
    expect(draft).toEqual({ id: setId, collectionId: collection, title: 'Set', examOnly: false, revision: 0, publishedRevision: null, questionCount: 1 })
    expect(await json(await manage(staff.cookie, `/practice-sets/${setId}`))).toEqual({ practiceSet: draft, nextCursor: null, questions: [{
      id: saved.id, item: { prompt: 'Which two?', interaction: { kind: 'choice', multiple: true, options: [
        { id: 'a', text: 'First', correct: true }, { id: 'b', text: 'Second', correct: false }, { id: 'c', text: 'Third', correct: true },
      ] } },
    }] })
    expect(await json(await manage(staff.cookie, `/practice-sets/${setId}/publish`, 'POST', { revision: 0 })))
      .toEqual({ practiceSet: { id: setId, collectionId: collection, title: 'Set', examOnly: false, revision: 0, publishedRevision: 0, questionCount: 1 } })
    expect((await json(await manage(staff.cookie, `/collections/${collection}`, 'PATCH', { action: 'publish', revision: 0 }))).collection)
      .toMatchObject({ revision: 1, status: 'published', hasPublishedContent: true })

    const exam = newId()
    const terms = { title: 'Saved exam', minutes: 20, passPercent: 50, sections: [{ slug: setId, count: 1 }] }
    const { exam: savedExam } = await json(await manage(staff.cookie, `/exams/${exam}`, 'PUT', { collectionId: collection, ...terms, revision: null }))
    expect(savedExam).toEqual({ id: exam, collectionId: collection, ...terms, revision: 0, publishedRevision: null, questionCount: 1 })
    expect(await json(await manage(staff.cookie, `/exams/${exam}`, 'PATCH', { action: 'publish', revision: 0 })))
      .toEqual({ exam: { id: exam, collectionId: collection, title: 'Saved exam', minutes: 20, passPercent: 50, revision: 0, publishedRevision: 0, questionCount: 1 } })

    const material = newId()
    const sections = [{ id: newId(), locator: 'Page 1', text: 'Saved material text.', format: 'plain' as const }]
    const { material: savedMaterial } = await json(await saveMaterial(staff.cookie, material,
      { collectionId: collection, title: 'Saved material', edition: '', sourceUrl: '', bankSlugs: [], sections, file: null }, null))
    expect(savedMaterial).toEqual({ id: material, collectionId: collection, title: 'Saved material', revision: 0, publishedRevision: null })
    expect((await json(await manage(staff.cookie, `/materials/${material}`))).material).toEqual({ id: material, collectionId: collection,
      title: 'Saved material', edition: '', sourceUrl: '', bankSlugs: [], file: null, revision: 0, publishedRevision: null })
    expect(await json(await manage(staff.cookie, `/materials/${material}`, 'PATCH', { action: 'publish', revision: 0 })))
      .toEqual({ material: { id: material, collectionId: collection, title: 'Saved material', revision: 0, publishedRevision: 0 } })
  })
})

describe('content publishing', () => {
  it('publishes reviewed revisions and audits every change exactly once', async () => {
    const staff = await owner()
    const editor = await manager('editor', ['groups.create', 'groups.read', 'groups.members.write', ...contentGrants])
    const learner = await signedIn('alice', { permissions: ['practice.view'] })
    const learners = newId()
    const collection = newId()
    const setId = newId()
    await expectStatus(manage(editor.cookie, `/groups/${learners}`, 'PUT', { name: unique('Trade learners') }), 204)
    await expectStatus(manage(editor.cookie, `/groups/${learners}/members`, 'POST', { account: learner.id }), 204)
    await expectStatus(manage(editor.cookie, `/collections/${collection}`, 'PUT', { title: 'Trade cohort', audience: 'groups', groupIds: [learners], revision: null }), 200)
    const publishCollection = () => manage(editor.cookie, `/collections/${collection}`, 'PATCH', { action: 'publish', revision: 0 })
    const publishable = async () => (await json(await manage(editor.cookie, '/workspace'))).collections
      .find((row: { id: string }) => row.id === collection).hasPublishedContent
    expect(await publishable()).toBe(false)
    expect((await publishCollection()).status).toBe(409)

    const draft = practiceSetSave({ collectionId: collection, title: 'Private trade practice', questions: [question()], revision: null })
    await expectStatus(manage(editor.cookie, `/practice-sets/${setId}`, 'PUT', draft), 200)
    const publishPracticeSet = (revision: number) => manage(editor.cookie, `/practice-sets/${setId}/publish`, 'POST', { revision })
    expect(await publishable()).toBe(false)
    await expectStatus(publishPracticeSet(0), 200)
    expect(await publishable()).toBe(true)
    expect((await publishPracticeSet(0)).status).toBe(409)
    const offered = async () => (await json(await call(`${api}/catalog/sets`, { cookie: learner.cookie }))).sets.some((set: { slug: string }) => set.slug === setId)
    expect(await offered()).toBe(false)
    await expectStatus(publishCollection(), 200)
    expect(await offered()).toBe(true)
    await expectStatus(manage(editor.cookie, `/collections/${collection}`, 'PATCH', { action: 'archive', revision: 1 }), 200)
    expect(await offered()).toBe(false)

    expect((await auditActions(staff.cookie)).sort()).toEqual([
      'group.created', 'group.member_added', 'collection.created', 'practice_set.created', 'practice_set.published', 'collection.published', 'collection.archived',
    ].sort())
    // Audit entries name the account or the content they changed, content only for readers who may read it.
    const names = async (actor: TestAccount) => Object.fromEntries((await auditEvents(actor.cookie))
      .map((event: { action: string; targetName: string | null }) => [event.action, event.targetName]))
    expect(await names(staff)).toEqual({
      'group.created': null, 'group.member_added': 'alice', 'collection.created': 'Trade cohort', 'collection.published': 'Trade cohort',
      'collection.archived': 'Trade cohort', 'practice_set.created': 'Private trade practice', 'practice_set.published': 'Private trade practice',
    })
    const auditor = await manager('auditor', ['audit.view'])
    // Without content access, an auditor sees who an entry is about, as with emails, but no content names.
    expect(Object.entries(await names(auditor)).filter(([, name]) => name !== null)).toEqual([['group.member_added', 'alice']])
  })

  it('makes published questions findable by their words in any language, best match first', async () => {
    const staff = await owner()
    const learner = await signedIn('searcher', { permissions: ['search.view'] })
    const practice = await publishedPractice(staff.cookie, [question('植物的光合作用需要阳光和水'), question('火山喷发后岩浆冷却')])
    // The question reads as one run of letters; only segmenting it into words finds it by a sentence that shares some.
    const { matches } = await json(await call(`${api}/tools/search?q=${encodeURIComponent('光合作用为什么需要阳光')}`, { cookie: learner.cookie }))
    expect(matches.map((match: { id: string }) => match.id)).toEqual([practice.questions[0]!.id])
    expect(await json(await call(`${api}/tools/search?q=${encodeURIComponent('the of and')}`, { cookie: learner.cookie }))).toEqual({ matches: [] })
  })

  it('publishes nothing when the publication fails', async () => {
    const editor = await manager('editor', contentGrants)
    const collection = newId()
    const setId = newId()
    await expectStatus(manage(editor.cookie, `/collections/${collection}`, 'PUT', { title: 'Collection', audience: 'signed_in', groupIds: [], revision: null }), 200)
    await expectStatus(manage(editor.cookie, `/practice-sets/${setId}`, 'PUT', practiceSetSave({ collectionId: collection, title: 'Set', questions: [question()], revision: null })), 200)
    await sql("CREATE TRIGGER fail_publication BEFORE INSERT ON catalog_questions BEGIN SELECT RAISE(ABORT, 'publication failure'); END")
    const failures = vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(await json(await manage(editor.cookie, `/practice-sets/${setId}/publish`, 'POST', { revision: 0 }), 500)).toEqual({ error: 'internal_error' })
    // The log names the route pattern and the failure, never the request's identifiers.
    expect(failures).toHaveBeenCalledWith('TestReady request failed', expect.objectContaining({
      method: 'POST', route: '/api/v1/manager/practice-sets/:id/publish', error: 'Error', message: expect.stringContaining('publication failure'),
    }))
    expect(JSON.stringify(failures.mock.calls)).not.toContain(setId)
    failures.mockRestore()
    await sql('DROP TRIGGER fail_publication')
    expect(await env.DB.prepare('SELECT COUNT(*) AS count FROM catalog_releases WHERE slug = ?').bind(setId).first('count')).toBe(0)
    expect(await env.DB.prepare("SELECT COUNT(*) AS count FROM manager_audit WHERE action = 'practice_set.published' AND target_id = ?").bind(setId).first('count')).toBe(0)
    await expectStatus(manage(editor.cookie, `/practice-sets/${setId}/publish`, 'POST', { revision: 0 }), 200)
  })
})

describe('collection audiences', () => {
  async function audienceFixture() {
    const staff = await owner()
    const editor = await manager('collection-editor')
    const [first, second] = [await group(unique('Trade learners')), await group(unique('AI lab'))]
    const target = newId()
    const input = { title: 'Two groups', audience: 'groups', groupIds: [first, second], revision: null as number | null }
    await expectStatus(manage(staff.cookie, `/collections/${target}`, 'PUT', input), 200)
    const row = async (actor: TestAccount) => (await json(await manage(actor.cookie, '/workspace'))).collections.find((item: { id: string }) => item.id === target)
    const save = (body: object) => manage(editor.cookie, `/collections/${target}`, 'PUT', { ...input, ...body })
    return { staff, editor, first, second, target, input, row, save }
  }

  it('hide groups a manager cannot see and keep them on a rename', async () => {
    const { staff, editor, first, second, input, row, save } = await audienceFixture()
    const audienceWrite = ['content.read', 'content.write', 'content.audience.write']
    await expectStatus(editPermissions(staff, editor.id, ['content.read']), 200)
    expect((await row(editor)).groupIds).toBeNull()
    expect((await save({ revision: 0, groupIds: null })).status).toBe(403)

    await expectStatus(editPermissions(staff, editor.id, audienceWrite), 200)
    await expectStatus(delegateGroup(staff, editor.id, first, ['groups.read']), 200)
    expect((await row(editor)).groupIds).toBeNull()
    expect((await save({ revision: 0, title: 'Guess' })).status).toBe(409)
    expect((await save({ revision: 0, audience: 'signed_in', groupIds: [] })).status).toBe(409)
    await expectStatus(save({ revision: 0, groupIds: null, title: 'Safe rename' }), 200)
    expect(new Set((await row(staff)).groupIds)).toEqual(new Set(input.groupIds))
    expect((await save({ revision: 1, audience: 'signed_in', groupIds: null })).status).toBe(400)
    expect((await manage(editor.cookie, `/collections/${newId()}`, 'PUT', { ...input, groupIds: null })).status).toBe(400)

    await expectStatus(delegateGroup(staff, editor.id, second, ['groups.read']), 200)
    expect(new Set((await row(editor)).groupIds)).toEqual(new Set(input.groupIds))
    await expectStatus(save({ revision: 1, groupIds: [first] }), 200)
    expect((await row(staff)).groupIds).toEqual([first])
  })

  it('change only with the audience grant', async () => {
    const { staff, editor, first, second, row, save } = await audienceFixture()
    await expectStatus(editPermissions(staff, editor.id, ['content.read', 'content.write', 'groups.read']), 200)
    await expectStatus(save({ revision: 0, title: 'Visible rename' }), 200)
    expect((await save({ revision: 1, groupIds: [first] })).status).toBe(409)
    expect((await manage(editor.cookie, `/collections/${newId()}`, 'PUT', { title: 'New', audience: 'groups', groupIds: [second], revision: null })).status).toBe(409)
    await expectStatus(editPermissions(staff, editor.id, ['content.read', 'content.write', 'content.audience.write', 'groups.read']), 200)
    await expectStatus(save({ revision: 1, groupIds: [first] }), 200)
    expect((await row(staff)).groupIds).toEqual([first])
  })
})

describe('collection delegations', () => {
  it('scope a manager to one collection\'s content, sources and tutor preview', async () => {
    const staff = await owner()
    const examiner = await manager('collection-examiner')
    const assigned = await publishedPractice(staff.cookie, [question()])
    const other = await publishedPractice(staff.cookie, [question()], { title: 'Other collection' })
    const material = newId()
    await expectStatus(saveMaterial(staff.cookie, material, {
      collectionId: other.collection, title: 'Restricted source', edition: '', sourceUrl: '', bankSlugs: [], file: null,
      sections: [{ id: newId(), locator: 'Page 1', text: 'Outside the assignment.', format: 'plain' as const }],
    }, null), 200)
    const assignment = `/accounts/${examiner.id}/collection-delegations/${assigned.collection}`
    const grants = ['content.read', 'content.write', 'content.publish', 'content.tutor.preview']
    const revision = await accessRevision(examiner.id)
    expect((await manage(examiner.cookie, assignment, 'PUT', { permissions: grants, revision })).status).toBe(403)
    expect((await manage(staff.cookie, assignment, 'PUT', { permissions: ['content.publish'], revision })).status).toBe(400)
    await expectStatus(manage(staff.cookie, assignment, 'PUT', { permissions: grants, revision }), 200)
    expect((await manage(staff.cookie, assignment, 'PUT', { permissions: [], revision })).status).toBe(409)

    expect((await json(await manage(examiner.cookie, '/workspace'))).collections.map((row: { id: string }) => row.id)).toEqual([assigned.collection])
    // Learnings follow the collection assignment: the examiner authors in theirs and cannot reach another collection's.
    const [mine, theirs] = [newId(), newId()]
    const learning = (collectionId: string) => ({ collectionId, title: 'Learning', description: '', references: [], revision: null, owned: false })
    expect((await json(await author(examiner.cookie, `/learnings/${mine}`, 'PUT', learning(assigned.collection)))).learning).toMatchObject({ id: mine, owned: false })
    expect((await json(await author(examiner.cookie, `/learnings/${mine}`))).workspace)
      .toMatchObject({ can: { edit: true, publish: true, previewGuide: true }, materials: [], learning: { owned: false } })
    expect((await author(examiner.cookie, `/learnings/${newId()}`, 'PUT', learning(other.collection))).status).toBe(404)
    await expectStatus(author(staff.cookie, `/learnings/${theirs}`, 'PUT', learning(other.collection)), 200)
    expect((await author(examiner.cookie, `/learnings/${theirs}`)).status).toBe(404)
    expect((await author(examiner.cookie, `/learnings/${theirs}`, 'PUT', { title: 'Learning', description: '', references: [], revision: 0 })).status).toBe(404)
    expect((await json(await author(examiner.cookie, `/collections/${other.collection}/learnings`))).learnings).toEqual([])
    expect((await json(await author(examiner.cookie, `/collections/${assigned.collection}/learnings`))).learnings)
      .toEqual([{ id: mine, title: 'Learning', revision: 0, publishedRevision: null }])
    expect((await manage(examiner.cookie, `/practice-sets/${assigned.slug}`)).status).toBe(200)
    expect((await manage(examiner.cookie, `/practice-sets/${other.slug}`)).status).toBe(404)
    expect((await manage(examiner.cookie, `/materials/${material}`)).status).toBe(404)
    expect((await manage(examiner.cookie, `/materials/${material}`, 'PATCH', { action: 'publish', revision: 0 })).status).toBe(404)
    expect((await manage(examiner.cookie, `/collections/${other.collection}/materials`)).status).toBe(404)
    const trial = (learningId: string) => call(`${api}/tutor/trials`, { cookie: examiner.cookie, method: 'POST',
      body: { question: 'What should I study?', locale: 'en', guide: { learningId, instructions: 'Trial guide only.' } } })
    expect((await trial(mine)).status).toBe(200)
    expect((await trial(theirs)).status).toBe(404)

    await expectStatus(manage(staff.cookie, assignment, 'PUT', { permissions: [], revision: revision + 1 }), 200)
    expect((await manage(examiner.cookie, '/workspace')).status).toBe(403)
  })

  it('list for Generate only the collections a manager may write', async () => {
    const staff = await owner()
    const writer = await manager('collection-writer')
    const reader = await manager('collection-reader', ['content.read'])
    const assigned = await publishedPractice(staff.cookie, [question()], { title: 'Writable collection' })
    const other = await publishedPractice(staff.cookie, [question()], { title: 'Another collection' })
    const writable = async (actor: TestAccount) => (await json(await manage(actor.cookie, '/collections/writable'))).collections
    await expectStatus(manage(staff.cookie, `/accounts/${writer.id}/collection-delegations/${assigned.collection}`, 'PUT',
      { permissions: ['content.read', 'content.write'], revision: await accessRevision(writer.id) }), 200)

    expect(await writable(writer)).toEqual([{ id: assigned.collection, title: 'Writable collection' }])
    expect(await writable(staff)).toEqual(expect.arrayContaining([
      { id: assigned.collection, title: 'Writable collection' }, { id: other.collection, title: 'Another collection' },
    ]))
    expect((await manage(reader.cookie, '/collections/writable')).status).toBe(403)
    expect((await manage((await signedIn('writable-learner')).cookie, '/collections/writable')).status).toBe(403)
  })
})

describe('management writes recheck access atomically', () => {
  async function raceFixture() {
    const staff = await signedIn('management-owner-race', { role: 'owner' })
    const editor = await signedIn('management-write-race', { role: 'manager' })
    const subject = await signedIn('management-subject-race')
    const scopedName = unique('Race group')
    const scoped = await group(scopedName)
    const collection = newId()
    const draft = newId()
    const raceQuestion = question()
    await env.DB.batch([
      env.DB.prepare('INSERT INTO collections (id, title, audience, published_at) VALUES (?, ?, ?, ?)').bind(collection, 'Race collection', 'signed_in', Date.now()),
      env.DB.prepare('INSERT INTO practice_set_drafts (id, collection_id, title) VALUES (?, ?, ?)').bind(draft, collection, 'Race draft'),
      env.DB.prepare('INSERT INTO management_grants (user_id, permission) SELECT ?, value FROM json_each(?)').bind(editor.id, JSON.stringify(contentGrants)),
      env.DB.prepare('INSERT INTO management_grants (user_id, group_id, permission) SELECT ?, ?, value FROM json_each(?)')
        .bind(editor.id, scoped, JSON.stringify(['groups.read', 'groups.write', 'groups.members.write'])),
    ])
    const tables = ['users', 'sessions', 'learner_groups', 'group_members', 'management_grants', 'account_permissions', 'collections',
      'collection_groups', 'practice_set_drafts', 'practice_set_questions', 'catalog_releases', 'catalog_questions', 'catalog_answer_keys', 'manager_audit']
    const snapshot = () => Promise.all(tables.map(async table => (await env.DB.prepare(`SELECT * FROM ${table} ORDER BY rowid`).all()).results))
    return {
      staff, editor, subject, scoped, scopedName, draft, snapshot,
      draftInput: practiceSetBatch.parse(practiceSetSave({ collectionId: collection, title: 'Updated race draft', questions: [raceQuestion], revision: 0 })),
    }
  }

  type Race = Awaited<ReturnType<typeof raceFixture>>

  /** Whether a repository write committed: it answers what it saved, or true. */
  const committed = async (write: Promise<unknown>) => ![null, false].includes(await write as null | boolean)

  // Each write path rechecks access in the batch that commits it; the access tests cover the states that decide it.
  it.each([
    { name: 'a content write after the session is revoked', change: (race: Race) => sql('DELETE FROM sessions WHERE token_digest = ?', race.editor.digest),
      run: (race: Race, db: D1Database) => new ContentRepository(scopeOf(race.editor, db)).saveDraft(race.draft, race.draftInput) },
  ])('access is rechecked inside the committing batch: $name', async ({ change, run }) => {
    const race = await raceFixture()
    let before: unknown
    // The change lands after the repository's reads, immediately before its write batch.
    const intercepted = {
      prepare: (query: string) => env.DB.prepare(query),
      batch: async (statements: D1PreparedStatement[]) => {
        await change(race)
        before = await race.snapshot()
        return env.DB.batch(statements)
      },
    } as unknown as D1Database
    expect(await committed(run(race, intercepted))).toBe(false)
    expect(await race.snapshot()).toEqual(before)
  })
})

