import { simpleDeck, slideFields } from './helpers/decks'
import { seedModelProfile } from './helpers/ai'
import { env } from 'cloudflare:workers'
import { beforeEach, describe, expect, it } from 'vitest'
import { learningLimits, newId } from '@testready/shared'
import { api, call, expectStatus, json, manage } from './helpers/api'
import { messageText, systemPrompt, toolCall } from './helpers/completion'
import { auditEvents, group, publishedPractice, question, signedIn, sql, grant, count, ids } from './helpers/fixtures'

import { author, learningFixture, orderSyllabus } from './helpers/learning'
import { modelProvider } from './helpers/model-provider'


beforeEach(() => seedModelProfile('openai/gpt-4o', 'openrouter'))

describe('own learnings', () => {
  it('let a learner with learning.create author a private learning that is live as it is saved', async () => {
    const fixture = await learningFixture()
    await fixture.publishAll()
    const { staff, reader, practice, readers, reference } = fixture
    const creator = await signedIn('creator', { permissions: ['learning.view', 'learning.create'] })
    const rival = await signedIn('rival', { permissions: ['learning.view', 'learning.create'] })
    await sql('INSERT INTO group_members (group_id, user_id) VALUES (?, ?), (?, ?)', readers, creator.id, readers, rival.id)
    // A collection the creator's groups cannot read, with a material of its own.
    const hidden = await publishedPractice(staff.cookie, [question()], { groupIds: [await group('Hidden readers')] })
    const hiddenMaterial = { id: newId(), section: newId() }
    await expectStatus(manage(staff.cookie, `/materials/${hiddenMaterial.id}`, 'PUT', { collectionId: hidden.collection, title: 'Hidden', edition: '',
      sourceUrl: '', bankSlugs: [], revision: null, sections: [{ id: hiddenMaterial.section, locator: '', text: 'Hidden text' }] }), 200)
    await expectStatus(manage(staff.cookie, `/materials/${hiddenMaterial.id}`, 'PATCH', { action: 'publish', revision: 0 }), 200)
    const mine = (path: string, method?: string, body?: unknown) => author(creator.cookie, path, method, body)
    const own = newId()
    const learningPath = `${api}/learning/learnings/${own}`
    const input = { collectionId: practice.collection, title: 'My plan', description: 'Before the exam', references: [], revision: null, owned: true }

    const creatable = (await json(await call(`${api}/learning`, { cookie: creator.cookie }))).collections
    expect(creatable).toContainEqual({ id: practice.collection, title: 'Practice collection' })
    expect(ids(creatable)).not.toContain(hidden.collection)
    expect((await json(await call(`${api}/learning`, { cookie: reader.cookie }))).collections).toEqual([])
    expect((await author(reader.cookie, `/learnings/${newId()}`, 'PUT', input)).status).toBe(403)
    // An own learning comes from a collection the learner can read, and cites only sections of that collection.
    expect((await mine(`/learnings/${newId()}`, 'PUT', { ...input, collectionId: hidden.collection })).status).toBe(404)
    const elsewhere = { materialId: hiddenMaterial.id, revision: 0, sectionId: hiddenMaterial.section }
    expect((await mine(`/learnings/${newId()}`, 'PUT', { ...input, references: [elsewhere] })).status).toBe(404)
    const created = (await json(await mine(`/learnings/${own}`, 'PUT', { ...input, references: [reference] }))).learning
    expect(created).toMatchObject({ id: own, owned: true, revision: 0, publishedRevision: 0, removable: true, references: [reference] })
    // A replayed create returns the learning it made.
    expect((await json(await mine(`/learnings/${own}`, 'PUT', input))).learning).toEqual(created)
    // Creation names its ownership: a learner cannot create a staff learning, and staff who also create learnings of their
    // own get one when they ask for it.
    expect((await mine(`/learnings/${newId()}`, 'PUT', { ...input, owned: false })).status).toBe(404)
    expect((await mine(`/learnings/${newId()}`, 'PUT', { ...input, owned: undefined })).status).toBe(400)
    await grant(staff.id, 'learning.view', 'learning.create')
    const staffOwn = newId()
    await sql('INSERT INTO group_members (group_id, user_id) VALUES (?, ?)', readers, staff.id)
    await expectStatus(author(staff.cookie, `/learnings/${staffOwn}`, 'PUT', input), 200)
    expect((await json(await author(staff.cookie, `/learnings/${staffOwn}`))).workspace)
      .toMatchObject({ can: { edit: true, publish: false, previewGuide: false }, learning: { owned: true } })
    const collectionLearning = newId()
    await expectStatus(author(staff.cookie, `/learnings/${collectionLearning}`, 'PUT', { ...input, owned: false }), 200)
    expect((await json(await author(staff.cookie, `/learnings/${collectionLearning}`))).workspace)
      .toMatchObject({ can: { edit: true, plan: true, publish: true, previewGuide: true }, learning: { owned: false, removable: true } })
    // The collection's list shows its staff learnings, never one a staff member keeps for themselves.
    const listed = (await json(await author(staff.cookie, `/collections/${practice.collection}/learnings`))).learnings.map((entry: { id: string }) => entry.id)
    expect(listed).toContain(collectionLearning)
    expect(listed).not.toContain(staffOwn)
    // Replaying a create with the other ownership changes nothing.
    await expectStatus(author(staff.cookie, `/learnings/${staffOwn}`, 'PUT', { ...input, owned: false }), 200)
    expect((await json(await author(staff.cookie, `/learnings/${staffOwn}`))).workspace.learning.owned).toBe(true)

    const { workspace } = await json(await mine(`/learnings/${own}`))
    expect(workspace).toMatchObject({ can: { edit: true, plan: false, publish: false, previewGuide: false }, learning: { owned: true, revision: 0, publishedRevision: 0, title: 'My plan' } })
    expect((await json(await call(learningPath, { cookie: creator.cookie }))).learning).toMatchObject({ owned: true, canEdit: true, title: 'My plan' })
    const [module, lecture] = [newId(), newId()]
    expect((await json(await mine(`/modules/${module}`, 'PUT', { learningId: own, title: 'Week 1', description: '', revision: null }))).module)
      .toEqual({ id: module, learningId: own, title: 'Week 1', position: 1, description: '', revision: 0, publishedRevision: 0, removable: true })
    const lectureDetails = { title: 'Ratios', objectives: 'Read ratios.', references: [], links: [],
      practice: { slug: practice.resource, version: 1, questionIds: [practice.questions[1]!.id] } }
    // Writes answer with the item as the editor lists it, editable details included, so the editor saves without rereading.
    expect((await json(await mine(`/lectures/${lecture}`, 'PUT', { learningId: own, moduleId: module, ...lectureDetails, revision: null }))).lecture)
      .toEqual({ id: lecture, learningId: own, moduleId: module, position: 1, ...lectureDetails, revision: 0, publishedRevision: null, removable: true, media: null })
    const card = { id: newId(), kind: 'note', x: 0, y: 0, width: 200, height: 100, text: 'My card', color: 'blue' }
    expect(await json(await mine(`/lectures/${lecture}/canvas`, 'PUT', { revision: 0, items: [card] }))).toEqual({ canvas: { revision: 1, items: [card] } })
    await expectStatus(mine(`/lectures/${lecture}/deck`, 'PUT', { revision: 1, deck: simpleDeck() }), 200)
    const details = { title: input.title, description: input.description, references: input.references }
    await expectStatus(mine(`/learnings/${own}`, 'PUT', { ...details, title: 'My exam plan', revision: 0 }), 200)
    // A save names only the learning's details: its collection and ownership are set once.
    expect((await mine(`/learnings/${own}`, 'PUT', { ...input, revision: 1 })).status).toBe(400)
    const overview = (await json(await call(learningPath, { cookie: creator.cookie }))).learning
    expect(overview).toMatchObject({ title: 'My exam plan', modules: [expect.objectContaining({ id: module })], lectures: [expect.objectContaining({ id: lecture, revision: 2 })] })
    expect((await json(await call(`${learningPath}/lectures/${lecture}/canvas`, { cookie: creator.cookie }))).canvas.base).toEqual([card])
    expect((await json(await call(`${api}/learning`, { cookie: creator.cookie }))).learnings)
      .toEqual(expect.arrayContaining([expect.objectContaining({ id: own, owned: true }), expect.objectContaining({ id: fixture.learningId, owned: false })]))

    // Nobody else sees it, staff included, and it has nothing to publish.
    for (const cookie of [rival.cookie, reader.cookie]) expect((await call(learningPath, { cookie })).status).toBe(404)
    expect((await author(rival.cookie, `/learnings/${own}`)).status).toBe(404)
    expect((await author(rival.cookie, `/learnings/${own}`, 'PUT', { ...details, revision: 1 })).status).toBe(404)
    expect((await author(reader.cookie, `/learnings/${own}`)).status).toBe(403)
    expect((await author(staff.cookie, `/learnings/${own}`)).status).toBe(404)
    expect(ids((await json(await author(staff.cookie, `/collections/${practice.collection}/learnings`))).learnings).sort()).toEqual([fixture.learningId, collectionLearning].sort())
    expect(await json(await mine(`/learnings/${own}`, 'PATCH', { action: 'publish', revision: 1 }), 409)).toEqual({ error: 'management_conflict' })
    expect((await mine(`/learnings/${own}`, 'PATCH', { action: 'withdraw', revision: 1 })).status).toBe(409)
    expect((await author(creator.cookie, `/collections/${practice.collection}/learnings`)).status).toBe(403)
    // Joining is the account's only audited act; its own learning records none.
    expect(await count("SELECT COUNT(*) AS count FROM manager_audit WHERE actor_id = ? AND action <> 'account.joined'", creator.id)).toBe(0)

    // Losing learning.create keeps the learning readable but no longer editable.
    await sql("DELETE FROM account_permissions WHERE user_id = ? AND permission = 'learning.create'", creator.id)
    expect((await json(await call(learningPath, { cookie: creator.cookie }))).learning.canEdit).toBe(false)
    expect((await mine(`/learnings/${own}`)).status).toBe(403)
    await sql("INSERT INTO account_permissions (user_id, permission) VALUES (?, 'learning.create')", creator.id)
    // An own learning can be deleted while it is live.
    await expectStatus(mine(`/learnings/${own}`, 'DELETE'), 204)
    expect((await call(learningPath, { cookie: creator.cookie })).status).toBe(404)
    expect(await count('SELECT COUNT(*) AS count FROM learning_lectures WHERE id = ?', lecture)).toBe(0)
  })

  it('limit the learnings an account creates for itself', async () => {
    const { practice, readers } = await learningFixture()
    const creator = await signedIn('creator', { permissions: ['learning.view', 'learning.create'] })
    await sql('INSERT INTO group_members (group_id, user_id) VALUES (?, ?)', readers, creator.id)
    const input = { collectionId: practice.collection, title: 'Plan', description: '', references: [], revision: null, owned: true }
    const first = newId()
    await expectStatus(author(creator.cookie, `/learnings/${first}`, 'PUT', input), 200)
    await env.DB.batch(Array.from({ length: learningLimits.owned - 1 }, () =>
      env.DB.prepare("INSERT INTO learnings (id, collection_id, owner_id, draft) VALUES (?, ?, ?, '{}')").bind(newId(), practice.collection, creator.id)))
    expect(await json(await author(creator.cookie, `/learnings/${newId()}`, 'PUT', input), 409)).toEqual({ error: 'learning_limit' })
    await expectStatus(author(creator.cookie, `/learnings/${first}`, 'PUT', input), 200)
  })
})

describe('authoring rules', () => {
  it('cap the syllabus and keep lectures in modules of their own learning', async () => {
    const { author: staffAuthor, learningId, moduleId, lectureId, lectureInput, lectureDetails, practice } = await learningFixture()
    const other = { learning: newId(), module: newId() }
    await expectStatus(staffAuthor(`/learnings/${other.learning}`, 'PUT', { collectionId: practice.collection, title: 'Other', description: '', references: [], revision: null, owned: false }), 200)
    await expectStatus(staffAuthor(`/modules/${other.module}`, 'PUT', { learningId: other.learning, title: 'Other module', description: '', revision: null }), 200)
    expect(await json(await staffAuthor(`/lectures/${newId()}`, 'PUT', { ...lectureInput, moduleId: other.module }), 409)).toEqual({ error: 'learning_sources_changed' })
    // A module belongs to the learning it was created in: saving it under another learning changes nothing.
    expect(await json(await staffAuthor(`/modules/${other.module}`, 'PUT', { learningId, title: 'Moved', description: '', revision: 0 }), 409))
      .toEqual({ error: 'management_conflict' })
    // A new module or lecture comes last; a lecture save keeps its module and place.
    const second = newId()
    expect((await json(await staffAuthor(`/modules/${second}`, 'PUT', { learningId, title: 'Second', description: '', revision: null }))).module)
      .toMatchObject({ id: second, position: 2 })
    const lecture = newId()
    expect((await json(await staffAuthor(`/lectures/${lecture}`, 'PUT', lectureInput))).lecture).toMatchObject({ moduleId, position: 2, revision: 0 })
    expect((await staffAuthor(`/lectures/${lecture}`, 'PUT', { ...lectureDetails, moduleId: second, revision: 0 })).status).toBe(400)
    expect((await json(await staffAuthor(`/lectures/${lecture}`, 'PUT', { ...lectureDetails, title: 'Renamed', revision: 0 }))).lecture)
      .toMatchObject({ moduleId, position: 2, revision: 1 })
    // The syllabus order numbers modules and lectures and moves lectures between modules of the learning, in one change;
    // only items whose place changed move to their next revision.
    const ordered = await json(await orderSyllabus(staffAuthor, learningId, [[second, [lecture]], [moduleId, [lectureId]]]))
    expect(ordered.modules.map((module: { id: string; position: number; revision: number }) => [module.id, module.position, module.revision]))
      .toEqual([[second, 1, 1], [moduleId, 2, 1]])
    expect(ordered.lectures.map((item: { id: string; moduleId: string; position: number; revision: number }) => [item.id, item.moduleId, item.position, item.revision]))
      .toEqual([[lecture, second, 1, 2], [lectureId, moduleId, 1, 2]])
    expect((await json(await staffAuthor(`/lectures/${lecture}`))).lecture).toMatchObject({ moduleId: second, position: 1, title: 'Renamed' })
    // A list that leaves out an item, adds another learning's module or names a stale revision changes nothing.
    const order = (modules: object[]) => staffAuthor(`/learnings/${learningId}/syllabus`, 'PUT', { modules })
    const current = [{ id: second, revision: 1, lectures: [{ id: lecture, revision: 2 }] }, { id: moduleId, revision: 1, lectures: [{ id: lectureId, revision: 2 }] }]
    expect(await json(await order(current.slice(0, 1)), 409)).toEqual({ error: 'management_conflict' })
    expect(await json(await order([...current, { id: other.module, revision: 0, lectures: [] }]), 409)).toEqual({ error: 'management_conflict' })
    expect(await json(await order([{ ...current[0]!, revision: 0 }, current[1]!]), 409)).toEqual({ error: 'management_conflict' })
    expect((await order([...current, current[0]!])).status).toBe(400)
    expect(await json(await author((await signedIn('syllabus-outsider')).cookie, `/learnings/${learningId}/syllabus`, 'PUT', { modules: current }), 403))
      .toEqual({ error: 'not_allowed' })
    expect((await json(await order(current))).modules.map((module: { revision: number }) => module.revision)).toEqual([1, 1])
    // A stale revision is a conflict.
    expect(await json(await staffAuthor(`/lectures/${lecture}`, 'PUT', { ...lectureDetails, revision: 0 }), 409)).toEqual({ error: 'management_conflict' })
    await env.DB.batch(Array.from({ length: learningLimits.modules - 2 }, () =>
      env.DB.prepare("INSERT INTO learning_modules (id, learning_id, draft) VALUES (?, ?, '{}')").bind(newId(), learningId)))
    expect(await json(await staffAuthor(`/modules/${newId()}`, 'PUT', { learningId, title: 'Too many', description: '', revision: null }), 409))
      .toEqual({ error: 'syllabus_limit' })
  })

  it('cite, show and ask only what the learning\'s own collection holds', async () => {
    const { staff, author: staffAuthor, learningId, lectureId, lectureDetails, learningDetails, practice } = await learningFixture()
    const elsewhere = await publishedPractice(staff.cookie, [question()])
    const material = { id: newId(), section: newId() }
    await expectStatus(manage(staff.cookie, `/materials/${material.id}`, 'PUT', { collectionId: elsewhere.collection, title: 'Elsewhere', edition: '',
      sourceUrl: '', bankSlugs: [], revision: null, sections: [{ id: material.section, locator: '', text: 'Readable elsewhere' }] }), 200)
    await expectStatus(manage(staff.cookie, `/materials/${material.id}`, 'PATCH', { action: 'publish', revision: 0 }), 200)
    const foreign = { materialId: material.id, revision: 0, sectionId: material.section }
    // A staff author who can read the other collection still cannot cite it: the learning's learners may not read it.
    expect(await json(await staffAuthor(`/learnings/${learningId}`, 'PUT', { ...learningDetails, references: [foreign], revision: 0 }), 409))
      .toEqual({ error: 'learning_sources_changed' })
    expect(await json(await staffAuthor(`/lectures/${lectureId}`, 'PUT', { ...lectureDetails, references: [foreign], revision: 2 }), 409))
      .toEqual({ error: 'learning_sources_changed' })
    expect(await json(await staffAuthor(`/lectures/${lectureId}`, 'PUT', {
      ...lectureDetails, practice: { slug: elsewhere.resource, version: 1, questionIds: [elsewhere.questions[0]!.id] }, revision: 2,
    }), 409)).toEqual({ error: 'learning_sources_changed' })
    const quiz = { ...slideFields('Check'), layout: 'quiz' as const, question: { slug: elsewhere.resource, version: 1, id: elsewhere.questions[0]!.id } }
    expect(await json(await staffAuthor(`/lectures/${lectureId}/deck`, 'PUT', { revision: 2, deck: simpleDeck(quiz) }), 409)).toEqual({ error: 'learning_sources_changed' })
    // The editor lists only the collection's own materials and practice sets.
    const { workspace } = await json(await staffAuthor(`/learnings/${learningId}`))
    expect(ids(workspace.materials)).not.toContain(material.id)
    expect(workspace.banks.map((bank: { slug: string }) => bank.slug)).toEqual([practice.resource])
  })

  it('read a draft saved back to what learners see as published, without publishing it again', async () => {
    const fixture = await learningFixture()
    await fixture.publishAll()
    const { author: staffAuthor, reader, learningId, moduleId, lectureId, lecturePath, learningDetails, moduleInput, lectureDetails, baseItem } = fixture
    const lecture = async () => (await json(await staffAuthor(`/lectures/${lectureId}`))).lecture
    const progress = (revision: number) => call(`${lecturePath}/progress`, { cookie: reader.cookie, method: 'PUT', body: { revision, completed: true } })
    await expectStatus(progress(2), 204)

    // Details: an edit is a draft change until it is reverted.
    expect((await json(await staffAuthor(`/lectures/${lectureId}`, 'PUT', { ...lectureDetails, title: 'Edited', revision: 2 }))).lecture)
      .toMatchObject({ revision: 3, publishedRevision: 2 })
    expect((await json(await staffAuthor(`/lectures/${lectureId}`, 'PUT', { ...lectureDetails, revision: 3 }))).lecture)
      .toMatchObject({ revision: 4, publishedRevision: 4 })
    // Canvas: the same, and the workspace lists the lecture the same way.
    const moved = { ...baseItem, x: 40 }
    expect((await json(await staffAuthor(`/lectures/${lectureId}/canvas`, 'PUT', { revision: 4, items: [moved] }))).canvas.revision).toBe(5)
    expect(await lecture()).toMatchObject({ revision: 5, publishedRevision: 2 })
    expect((await json(await staffAuthor(`/lectures/${lectureId}/canvas`, 'PUT', { revision: 5, items: [baseItem] }))).canvas.revision).toBe(6)
    expect(await lecture()).toMatchObject({ revision: 6, publishedRevision: 6 })
    // Learners still see the publication they had, so their progress on it holds.
    expect((await json(await call(lecturePath, { cookie: reader.cookie }))).lecture).toMatchObject({ revision: 2, completed: true })

    // Modules and learnings read the same way.
    expect((await json(await staffAuthor(`/modules/${moduleId}`, 'PUT', { ...moduleInput, title: 'Edited', revision: 0 }))).module)
      .toMatchObject({ revision: 1, publishedRevision: 0 })
    expect((await json(await staffAuthor(`/modules/${moduleId}`, 'PUT', { ...moduleInput, revision: 1 }))).module)
      .toMatchObject({ revision: 2, publishedRevision: 2 })
    expect((await json(await staffAuthor(`/learnings/${learningId}`, 'PUT', { ...learningDetails, description: 'Edited', revision: 0 }))).learning)
      .toMatchObject({ revision: 1, publishedRevision: 0 })
    expect((await json(await staffAuthor(`/learnings/${learningId}`, 'PUT', { ...learningDetails, revision: 1 }))).learning)
      .toMatchObject({ revision: 2, publishedRevision: 2 })
    const { workspace } = await json(await staffAuthor(`/learnings/${learningId}`))
    expect(workspace.learning).toMatchObject({ revision: 2, publishedRevision: 2 })
    expect(workspace.modules[0]).toMatchObject({ revision: 2, publishedRevision: 2 })
    expect(workspace.lectures[0]).toMatchObject({ revision: 6, publishedRevision: 6 })

    // A later edit is a draft change again, and revisions still guard every write.
    expect((await json(await staffAuthor(`/lectures/${lectureId}`, 'PUT', { ...lectureDetails, title: 'Edited again', revision: 6 }))).lecture)
      .toMatchObject({ revision: 7, publishedRevision: 2 })
    expect(await json(await staffAuthor(`/lectures/${lectureId}`, 'PUT', { ...lectureDetails, revision: 6 }), 409)).toEqual({ error: 'management_conflict' })
    await expectStatus(staffAuthor(`/lectures/${lectureId}`, 'PATCH', { action: 'publish', revision: 7 }), 200)
    expect(await lecture()).toMatchObject({ revision: 7, publishedRevision: 7, title: 'Edited again' })
    // The audit history names what each change was made to, by its current name.
    const named = (await auditEvents(fixture.staff.cookie))
      .map((event: { action: string; targetName: string | null }) => [event.action, event.targetName])
    expect(named).toEqual(expect.arrayContaining([['lecture.published', 'Edited again'], ['lecture.canvas_updated', 'Edited again'],
      ['module.updated', 'Topic'], ['learning.updated', 'Foundations']]))
  })

  it('delete only what is not published, with what learners kept on it, and audit staff changes', async () => {
    const fixture = await learningFixture()
    await fixture.publishAll()
    const { staff, reader, author: staffAuthor, learningId, moduleId, lectureId, lecturePath, sessions } = fixture
    await json(await call(`${lecturePath}/canvas`, { cookie: reader.cookie, method: 'PUT', body: { revision: null, items: [] } }))
    await sql(`INSERT INTO tutor_canvas_outputs (id, user_id, kind, canvas_id, lecture_revision, evidence, draft, note_items)
      VALUES (?, ?, 'lecture', ?, 1, '[]', '{}', '[]')`, newId(), reader.id, lectureId)
    const chat = newId()
    await sql(`INSERT INTO learning_sessions (id, user_id, learning_id, lecture_id, title, goal, updated_at) VALUES (?, ?, ?, ?, 'About the lecture', '', 1)`,
      chat, reader.id, learningId, lectureId)
    const { workspace } = await json(await staffAuthor(`/learnings/${learningId}`))
    expect([workspace.learning.removable, workspace.modules[0].removable, workspace.lectures[0].removable]).toEqual([false, false, false])
    for (const path of [`/lectures/${lectureId}`, `/modules/${moduleId}`, `/learnings/${learningId}`]) {
      expect(await json(await staffAuthor(path, 'DELETE'), 409), path).toEqual({ error: 'management_conflict' })
    }
    expect((await author(reader.cookie, `/lectures/${lectureId}`, 'DELETE')).status).toBe(403)
    // A withdrawn lecture's draft moved to a new module still keeps the module it was published in from going, and the new
    // module goes only with what is in it while nothing there is published.
    const fresh = newId()
    await expectStatus(staffAuthor(`/modules/${fresh}`, 'PUT', { learningId, title: 'New', description: '', revision: null }), 200)
    const moved = await json(await orderSyllabus(staffAuthor, learningId, [[moduleId, []], [fresh, [lectureId]]]))
    expect(moved.lectures).toEqual([expect.objectContaining({ id: lectureId, moduleId: fresh, revision: 3, publishedRevision: 2, removable: false })])
    const afterMove = (await json(await staffAuthor(`/learnings/${learningId}`))).workspace
    expect(afterMove.modules).toContainEqual(expect.objectContaining({ id: fresh, removable: false }))
    expect(await json(await staffAuthor(`/modules/${fresh}`, 'DELETE'), 409)).toEqual({ error: 'management_conflict' })
    expect(await json(await staffAuthor(`/modules/${moduleId}`, 'DELETE'), 409)).toEqual({ error: 'management_conflict' })
    expect((await call(lecturePath, { cookie: reader.cookie })).status).toBe(200)
    expect((await json(await staffAuthor(`/lectures/${lectureId}`, 'PATCH', { action: 'withdraw', revision: 3 }))).lecture)
      .toMatchObject({ publishedRevision: null, removable: true })
    const afterWithdraw = (await json(await staffAuthor(`/learnings/${learningId}`))).workspace
    expect(afterWithdraw.modules).toContainEqual(expect.objectContaining({ id: moduleId, removable: false }))
    await expectStatus(staffAuthor(`/lectures/${lectureId}`, 'DELETE'), 204)
    expect((await staffAuthor(`/lectures/${lectureId}`, 'DELETE')).status).toBe(404)
    expect(await count('SELECT COUNT(*) AS count FROM lecture_boards WHERE lecture_id = ?', lectureId)).toBe(0)
    expect(await count("SELECT COUNT(*) AS count FROM tutor_canvas_outputs WHERE canvas_id = ?", lectureId)).toBe(0)
    // The learner's chat about the deleted lecture stays in the learning without an anchor.
    expect((await json(await call(`${sessions}/${chat}`, { cookie: reader.cookie }))).session).toMatchObject({ id: chat, lectureId: null })
    await expectStatus(staffAuthor(`/modules/${fresh}`, 'DELETE'), 204)
    await expectStatus(staffAuthor(`/learnings/${learningId}`, 'PATCH', { action: 'withdraw', revision: 0 }), 200)
    // A withdrawn learning still holds a published module; the learning goes with it.
    await expectStatus(staffAuthor(`/learnings/${learningId}`, 'DELETE'), 204)
    expect(await count('SELECT COUNT(*) AS count FROM learning_modules WHERE learning_id = ?', learningId)).toBe(0)

    const actions = (await auditEvents(staff.cookie)).map((event: { action: string }) => event.action)
    expect(actions).toEqual(expect.arrayContaining(['learning.created', 'module.created', 'lecture.created', 'lecture.canvas_updated',
      'learning.published', 'module.published', 'lecture.published', 'lecture.withdrawn', 'lecture.deleted', 'learning.withdrawn', 'learning.deleted']))
    expect(actions).toContain('module.deleted')
  })
})

describe('AI syllabus planning', () => {
  const plan = {
    modules: [{
      title: 'Circuits', description: 'Series and parallel circuits.',
      lectures: [
        {
          title: 'Series circuits', objectives: 'Explain current in a series circuit.', sources: ['S2', 'S9', 'bogus'], questions: ['Q1', 'Q2', 'Q42'],
        },
        {
          title: 'Parallel circuits', objectives: 'Find the total resistance of parallel branches.', sources: ['[S4]'], questions: [],
        },
      ],
    }],
    gaps: ['Three-phase power'],
  }
  const planBody = (instructions = '') => ({ instructions, requestId: newId() })

  async function planningFixture() {
    const fixture = await learningFixture()
    const material = { id: newId(), sections: [newId(), newId()] }
    await expectStatus(manage(fixture.staff.cookie, `/materials/${material.id}`, 'PUT', {
      collectionId: fixture.practice.collection, title: 'Wiring guide', edition: '', sourceUrl: '', bankSlugs: [], revision: null,
      sections: [{ id: material.sections[0], locator: 'Chapter 1', text: 'Series circuits share one current.' },
        { id: material.sections[1], locator: 'Chapter 2', text: 'Parallel circuits split the current.' }],
    }), 200)
    await expectStatus(manage(fixture.staff.cookie, `/materials/${material.id}`, 'PATCH', { action: 'publish', revision: 0 }), 200)
    let prompt = ''
    modelProvider.script(request => {
      if (!systemPrompt(request).startsWith('You design the syllabus')) return undefined
      prompt = messageText(request.messages[1])
      return { tool_calls: [toolCall('plan', 'submit_result', plan)] }
    })
    return { ...fixture, material, prompt: () => prompt }
  }

  it('drafts modules and lectures grounded in the collection\'s materials and question bank', async () => {
    const { staff, reader, practice, material, learningId, moduleId, prompt, author: staffAuthor } = await planningFixture()
    expect((await author(reader.cookie, `/learnings/${learningId}/plan`, 'POST', planBody())).status).toBe(403)
    const { workspace, gaps } = await json(await staffAuthor(`/learnings/${learningId}/plan`, 'POST', planBody('Keep it short.')))
    // Topics the materials cannot teach come back to the author.
    expect(gaps).toEqual(['Three-phase power'])
    // The collection's materials take turns, so each is read within the prompt's bounds.
    expect(prompt()).toContain('[S1] Approved learner reference — Page 2')
    expect(prompt()).toContain('[S2] Wiring guide — Chapter 1\nSeries circuits share one current.')
    expect(prompt()).toContain('[S4] Wiring guide — Chapter 2')
    expect(prompt()).toContain(`[Q1] (${practice.resource}) ${practice.questions[0]!.stem}`)
    expect(prompt()).toContain('Keep it short.')
    const planned = workspace.modules.find((module: { id: string }) => module.id !== moduleId)
    expect(planned).toMatchObject({ title: 'Circuits', position: 2, publishedRevision: null, removable: true })
    const lectures = workspace.lectures.filter((lecture: { moduleId: string }) => lecture.moduleId === planned.id)
    expect(lectures.map((lecture: { title: string; position: number }) => [lecture.title, lecture.position])).toEqual([['Series circuits', 1], ['Parallel circuits', 2]])

    const series = (await json(await staffAuthor(`/lectures/${lectures[0].id}`))).lecture
    expect(series).toMatchObject({
      objectives: 'Explain current in a series circuit.', links: [], media: null, publishedRevision: null,
      references: [{ materialId: material.id, revision: 0, sectionId: material.sections[0] }],
      practice: { slug: practice.resource, version: 1, questionIds: [practice.questions[0]!.id, practice.questions[1]!.id] },
    })
    expect(series.items).toEqual([])
    expect(series.deck).toBeNull()
    const parallel = (await json(await staffAuthor(`/lectures/${lectures[1].id}`))).lecture
    expect(parallel).toMatchObject({ objectives: 'Find the total resistance of parallel branches.', practice: null,
      references: [{ materialId: material.id, revision: 0, sectionId: material.sections[1] }] })
    await expectStatus(staffAuthor(`/lectures/${lectures[0].id}`, 'PATCH', { action: 'publish', revision: 0 }), 409)
    await expectStatus(staffAuthor(`/lectures/${lectures[0].id}/deck`, 'PUT', { revision: 0, deck: simpleDeck() }), 200)
    await expectStatus(staffAuthor(`/lectures/${lectures[0].id}`, 'PATCH', { action: 'publish', revision: 1 }), 200)
    expect(await count('SELECT tokens AS count FROM ai_daily_usage WHERE user_id = ?', staff.id)).toBeGreaterThan(0)
    expect((await auditEvents(staff.cookie)).map((event: { action: string }) => event.action)).toContain('learning.planned')
  })

  it('saves a plan once per request, and only while what it read and the author\'s grant still hold', async () => {
    const { practice, readers, material, learningId, author: staffAuthor } = await planningFixture()
    const plans = () => modelProvider.calls.filter(entry => entry.body && systemPrompt(entry.body).startsWith('You design the syllabus')).length
    const modules = () => count('SELECT COUNT(*) AS count FROM learning_modules WHERE learning_id = ?', learningId)
    const plan = `/learnings/${learningId}/plan`

    // A retry of a saved plan returns the learning and the plan's gaps without asking the model again or adding the plan twice.
    const body = planBody()
    const first = await json(await staffAuthor(plan, 'POST', body))
    expect(first.gaps).toEqual(['Three-phase power'])
    expect(await modules()).toBe(2)
    const retried = await json(await staffAuthor(plan, 'POST', body))
    expect(retried).toEqual(first)
    expect(plans()).toBe(1)
    expect(await modules()).toBe(2)

    // A concurrent retry that claims the request while the model works wins: this call saves nothing of its plan and
    // answers with the winner's gaps.
    const raced = planBody()
    modelProvider.duringNextInference(() => sql(`INSERT INTO learning_plans (request_id, learning_id, claim, gaps, created_at)
      VALUES (?, ?, 'other-call', '["Earthing"]', 1)`, raced.requestId, learningId))
    expect((await json(await staffAuthor(plan, 'POST', raced))).gaps).toEqual(['Earthing'])
    expect(await modules()).toBe(2)
    expect(await count('SELECT COUNT(*) AS count FROM learning_lectures WHERE learning_id = ?', learningId)).toBe(3)

    // A section the plan cites is withdrawn while the model works: the plan no longer holds and saves nothing.
    modelProvider.duringNextInference(() => sql('UPDATE study_materials SET publication = NULL, published_revision = NULL WHERE id = ?', material.id))
    expect(await json(await staffAuthor(plan, 'POST', planBody()), 409)).toEqual({ error: 'learning_sources_changed' })
    expect(await modules()).toBe(2)

    // An owner who loses the tutor grant while the model works keeps nothing of the plan.
    const creator = await signedIn('planning-creator', { permissions: ['learning.view', 'learning.create', 'learning.explain'] })
    const own = newId()
    await sql('INSERT INTO group_members (group_id, user_id) VALUES (?, ?)', readers, creator.id)
    await expectStatus(author(creator.cookie, `/learnings/${own}`, 'PUT', { collectionId: practice.collection, title: 'Mine', description: '', references: [], revision: null, owned: true }), 200)
    modelProvider.duringNextInference(() => sql("DELETE FROM account_permissions WHERE user_id = ? AND permission = 'learning.explain'", creator.id))
    expect((await author(creator.cookie, `/learnings/${own}/plan`, 'POST', planBody())).status).toBe(404)
    expect(await count('SELECT COUNT(*) AS count FROM learning_modules WHERE learning_id = ?', own)).toBe(0)
  })

  it('refuses a plan with an empty lecture list and saves nothing', async () => {
    const { learningId, author: staffAuthor } = await planningFixture()
    modelProvider.script(request => systemPrompt(request).startsWith('You design the syllabus')
      ? { tool_calls: [toolCall('plan', 'submit_result', { modules: [{ ...plan.modules[0], lectures: [] }] })] }
      : undefined)
    expect(await json(await staffAuthor(`/learnings/${learningId}/plan`, 'POST', planBody()), 502)).toEqual({ error: 'ai_completion_failed' })
    expect(await count('SELECT COUNT(*) AS count FROM learning_modules WHERE learning_id = ?', learningId)).toBe(1)
  })

  it('plans an own learning only with the tutor granted, and refuses a plan that exceeds the syllabus', async () => {
    const { practice, readers, learningId, author: staffAuthor } = await planningFixture()
    const creator = await signedIn('creator', { permissions: ['learning.view', 'learning.create'] })
    await sql('INSERT INTO group_members (group_id, user_id) VALUES (?, ?)', readers, creator.id)
    const own = newId()
    await expectStatus(author(creator.cookie, `/learnings/${own}`, 'PUT', { collectionId: practice.collection, title: 'Mine', description: '', references: [], revision: null, owned: true }), 200)
    expect((await author(creator.cookie, `/learnings/${own}/plan`, 'POST', planBody())).status).toBe(404)
    await sql("INSERT INTO account_permissions (user_id, permission) VALUES (?, 'learning.explain')", creator.id)
    const { workspace } = await json(await author(creator.cookie, `/learnings/${own}/plan`, 'POST', planBody()))
    expect(workspace.lectures.map((lecture: { publishedRevision: number | null }) => lecture.publishedRevision)).toEqual([null, null])
    // A planned lecture is available to study once its deck is saved.
    expect((await json(await call(`${api}/learning/learnings/${own}`, { cookie: creator.cookie }))).learning.lectures).toHaveLength(0)

    await env.DB.batch(Array.from({ length: learningLimits.modules - 1 }, () =>
      env.DB.prepare("INSERT INTO learning_modules (id, learning_id, draft) VALUES (?, ?, '{}')").bind(newId(), learningId)))
    expect(await json(await staffAuthor(`/learnings/${learningId}/plan`, 'POST', planBody()), 409)).toEqual({ error: 'syllabus_limit' })
    expect(await count('SELECT COUNT(*) AS count FROM learning_modules WHERE learning_id = ?', learningId)).toBe(learningLimits.modules)
    expect(await count('SELECT COUNT(*) AS count FROM learning_lectures WHERE learning_id = ?', learningId)).toBe(1)
  })
})
