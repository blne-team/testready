import { seedModelProfile } from './helpers/ai'
import { env } from 'cloudflare:workers'
import { beforeAll, describe, expect, it } from 'vitest'
import { boardObjectLimits, learnerLesson, learnerQuotaDefaults, learningLimits, newId, pageLimits, requestBodyLimits, type LessonDocument, type LessonObject, type LessonPage } from '@testready/shared'
import { api, call, expectStatus, json, manage } from './helpers/api'
import { auditEvents, group, practiceSetSave, publishedPractice, question, signedIn, sql, grant, count, ids } from './helpers/fixtures'

import { author, draftLecture, learningFixture, lectureFixture, orderSyllabus, prepareNarration, wholeLecture } from './helpers/learning'
import { lessonAnimation, lessonImage, lottie, sampleLesson, firstPage, lessonSave } from './helpers/lessons'
import { upload } from './helpers/api'
import { conversationPath, tutorImage } from './helpers/tutor'
import { saveMaterial } from './helpers/materials'

const png = Uint8Array.from(atob(tutorImage.split(',')[1]!), character => character.charCodeAt(0))


beforeAll(() => seedModelProfile('openai/gpt-4o', 'openrouter'))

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
    await expectStatus(saveMaterial(staff.cookie, hiddenMaterial.id, { collectionId: hidden.collection, title: 'Hidden', edition: '',
      sourceUrl: '', practiceSetIds: [], file: null, sections: [{ id: hiddenMaterial.section, locator: '', text: 'Hidden text', format: 'plain' }] }, null), 200)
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
      .toMatchObject({ can: { edit: true, publish: true, previewGuide: true }, learning: { owned: false, removable: true } })
    // The collection's list shows its staff learnings, never one a staff member keeps for themselves.
    const listed = (await json(await author(staff.cookie, `/collections/${practice.collection}/learnings`))).learnings.map((entry: { id: string }) => entry.id)
    expect(listed).toContain(collectionLearning)
    expect(listed).not.toContain(staffOwn)
    // Replaying a create with the other ownership changes nothing.
    await expectStatus(author(staff.cookie, `/learnings/${staffOwn}`, 'PUT', { ...input, owned: false }), 200)
    expect((await json(await author(staff.cookie, `/learnings/${staffOwn}`))).workspace.learning.owned).toBe(true)

    const { workspace } = await json(await mine(`/learnings/${own}`))
    expect(workspace).toMatchObject({ can: { edit: true, publish: false, previewGuide: false }, learning: { owned: true, revision: 0, publishedRevision: 0, title: 'My plan' } })
    expect((await json(await call(learningPath, { cookie: creator.cookie }))).learning).toMatchObject({ owned: true, canEdit: true, title: 'My plan' })
    const [module, lecture] = [newId(), newId()]
    expect((await json(await mine(`/modules/${module}`, 'PUT', { learningId: own, title: 'Week 1', description: '', revision: null }))).module)
      .toEqual({ id: module, learningId: own, title: 'Week 1', position: 1, description: '', revision: 0, publishedRevision: 0, removable: true })
    const lectureDetails = { title: 'Ratios', objectives: 'Read ratios.', references: [],
      practice: { slug: practice.slug, version: 1, questionIds: [practice.questions[1]!.id] } }
    // Writes answer with the item as the editor lists it, editable details included, so the editor saves without rereading.
    expect((await json(await mine(`/lectures/${lecture}`, 'PUT', { learningId: own, moduleId: module, ...lectureDetails, revision: null }))).lecture)
      .toEqual({ id: lecture, learningId: own, moduleId: module, position: 1, ...lectureDetails, revision: 0, publishedRevision: null, removable: true })
    await expectStatus(mine(`/lectures/${lecture}/lesson`, 'PUT', lessonSave(0, sampleLesson())), 200)
    const details = { title: input.title, description: input.description, references: input.references }
    await expectStatus(mine(`/learnings/${own}`, 'PUT', { ...details, title: 'My exam plan', revision: 0 }), 200)
    // A save names only the learning's details: its collection and ownership are set once.
    expect((await mine(`/learnings/${own}`, 'PUT', { ...input, revision: 1 })).status).toBe(400)
    const overview = (await json(await call(learningPath, { cookie: creator.cookie }))).learning
    expect(overview).toMatchObject({ title: 'My exam plan', modules: [expect.objectContaining({ id: module })], lectures: [expect.objectContaining({ id: lecture, revision: 1 })] })
    expect((await json(await call(`${learningPath}/lectures/${lecture}`, { cookie: creator.cookie }))).lesson.pages).toEqual(learnerLesson(sampleLesson()).pages)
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
    await env.DB.batch(Array.from({ length: learnerQuotaDefaults.learnings - 1 }, () =>
      env.DB.prepare("INSERT INTO learnings (id, collection_id, owner_id, draft) VALUES (?, ?, ?, '{}')").bind(newId(), practice.collection, creator.id)))
    expect(await json(await author(creator.cookie, `/learnings/${newId()}`, 'PUT', input), 409))
      .toEqual({ error: 'learning_limit', limit: learnerQuotaDefaults.learnings, used: learnerQuotaDefaults.learnings })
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
      .toEqual([[lecture, second, 1, 2], [lectureId, moduleId, 1, 1]])
    expect((await json(await staffAuthor(`/lectures/${lecture}`))).lecture).toMatchObject({ moduleId: second, position: 1, title: 'Renamed' })
    // A list that leaves out an item, adds another learning's module or names a stale revision changes nothing.
    const order = (modules: object[]) => staffAuthor(`/learnings/${learningId}/syllabus`, 'PUT', { modules })
    const current = [{ id: second, revision: 1, lectures: [{ id: lecture, revision: 2 }] }, { id: moduleId, revision: 1, lectures: [{ id: lectureId, revision: 1 }] }]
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
    await expectStatus(saveMaterial(staff.cookie, material.id, { collectionId: elsewhere.collection, title: 'Elsewhere', edition: '',
      sourceUrl: '', practiceSetIds: [], file: null, sections: [{ id: material.section, locator: '', text: 'Readable elsewhere', format: 'plain' }] }, null), 200)
    await expectStatus(manage(staff.cookie, `/materials/${material.id}`, 'PATCH', { action: 'publish', revision: 0 }), 200)
    const foreign = { materialId: material.id, revision: 0, sectionId: material.section }
    // A staff author who can read the other collection still cannot cite it: the learning's learners may not read it.
    expect(await json(await staffAuthor(`/learnings/${learningId}`, 'PUT', { ...learningDetails, references: [foreign], revision: 0 }), 409))
      .toEqual({ error: 'learning_sources_changed' })
    expect(await json(await staffAuthor(`/lectures/${lectureId}`, 'PUT', { ...lectureDetails, references: [foreign], revision: 1 }), 409))
      .toEqual({ error: 'learning_sources_changed' })
    expect(await json(await staffAuthor(`/lectures/${lectureId}`, 'PUT', {
      ...lectureDetails, practice: { slug: elsewhere.slug, version: 1, questionIds: [elsewhere.questions[0]!.id] }, revision: 1,
    }), 409)).toEqual({ error: 'learning_sources_changed' })
    // The editor lists only the collection's own materials and practice sets.
    const { workspace } = await json(await staffAuthor(`/learnings/${learningId}`))
    expect(ids(workspace.materials)).not.toContain(material.id)
    expect(workspace.banks.map((bank: { slug: string }) => bank.slug)).toEqual([practice.slug])
    // An exam-only set of the collection is no checkpoint: the editor leaves it out, and a lecture cannot ask its questions.
    const held = { slug: newId(), questions: [question('Held for the exam')] }
    await expectStatus(manage(staff.cookie, `/practice-sets/${held.slug}`, 'PUT',
      practiceSetSave({ collectionId: practice.collection, title: 'Exam pool', examOnly: true, questions: held.questions, revision: null })), 200)
    await expectStatus(manage(staff.cookie, `/practice-sets/${held.slug}/publish`, 'POST', { revision: 0 }), 200)
    expect((await json(await staffAuthor(`/learnings/${learningId}`))).workspace.banks.map((bank: { slug: string }) => bank.slug)).toEqual([practice.slug])
    expect(await json(await staffAuthor(`/lectures/${lectureId}`, 'PUT', {
      ...lectureDetails, practice: { slug: held.slug, version: 1, questionIds: [held.questions[0]!.id] }, revision: 1,
    }), 409)).toEqual({ error: 'learning_sources_changed' })
  })

  it('read a draft saved back to what learners see as published, without publishing it again', async () => {
    const fixture = await learningFixture()
    await fixture.publishAll()
    const { author: staffAuthor, reader, learningId, moduleId, lectureId, lecturePath, learningDetails, moduleInput, lectureDetails, lesson } = fixture
    const lecture = async () => (await json(await staffAuthor(`/lectures/${lectureId}`))).lecture
    const progress = (revision: number) => call(`${lecturePath}/progress`, { cookie: reader.cookie, method: 'PUT', body: { revision, step: 1 } })
    await expectStatus(progress(1), 204)

    // Details: an edit is a draft change until it is reverted.
    expect((await json(await staffAuthor(`/lectures/${lectureId}`, 'PUT', { ...lectureDetails, title: 'Edited', revision: 1 }))).lecture)
      .toMatchObject({ revision: 2, publishedRevision: 1 })
    expect((await json(await staffAuthor(`/lectures/${lectureId}`, 'PUT', { ...lectureDetails, revision: 2 }))).lecture)
      .toMatchObject({ revision: 3, publishedRevision: 3 })
    // The lesson: the same, and the workspace lists the lecture the same way.
    const relabelled = { ...lesson, lang: 'en-GB' }
    expect((await json(await staffAuthor(`/lectures/${lectureId}/lesson`, 'PUT', lessonSave(3, relabelled)))).revision).toBe(4)
    expect(await lecture()).toMatchObject({ revision: 4, publishedRevision: 1 })
    expect((await json(await staffAuthor(`/lectures/${lectureId}/lesson`, 'PUT', lessonSave(4, lesson)))).revision).toBe(5)
    expect(await lecture()).toMatchObject({ revision: 5, publishedRevision: 5 })
    // Learners still see the publication they had, so their progress on it holds.
    expect((await json(await call(lecturePath, { cookie: reader.cookie }))).lecture).toMatchObject({ revision: 1 })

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
    expect(workspace.lectures[0]).toMatchObject({ revision: 5, publishedRevision: 5 })

    // A later edit is a draft change again, and revisions still guard every write.
    expect((await json(await staffAuthor(`/lectures/${lectureId}`, 'PUT', { ...lectureDetails, title: 'Edited again', revision: 5 }))).lecture)
      .toMatchObject({ revision: 6, publishedRevision: 1 })
    expect(await json(await staffAuthor(`/lectures/${lectureId}`, 'PUT', { ...lectureDetails, revision: 5 }), 409)).toEqual({ error: 'management_conflict' })
    await prepareNarration(staffAuthor, lectureId)
    await expectStatus(staffAuthor(`/lectures/${lectureId}`, 'PATCH', { action: 'publish', revision: 6 }), 200)
    expect(await lecture()).toMatchObject({ revision: 6, publishedRevision: 6, title: 'Edited again' })
    // The audit history names what each change was made to, by its current name.
    const named = (await auditEvents(fixture.staff.cookie))
      .map((event: { action: string; targetName: string | null }) => [event.action, event.targetName])
    expect(named).toEqual(expect.arrayContaining([['lecture.published', 'Edited again'], ['lecture.lesson_written', 'Edited again'],
      ['module.updated', 'Topic'], ['learning.updated', 'Foundations']]))
  })

  it('delete only what is not published, with what learners kept on it, and audit staff changes', async () => {
    const fixture = await learningFixture()
    await fixture.publishAll()
    const { staff, reader, author: staffAuthor, learningId, moduleId, lectureId, lecturePath, learningPath } = fixture
    const lectureBoard = newId()
    await expectStatus(call(`${learningPath}/boards/${lectureBoard}`, { cookie: reader.cookie, method: 'PUT', body: { lectureId } }), 200)
    const chat = newId()
    await sql(`INSERT INTO tutor_conversations (id, user_id, kind, learning_id, lecture_id, title, updated_at)
      VALUES (?, ?, 'learning', ?, ?, 'About the lecture', 1)`, chat, reader.id, learningId, lectureId)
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
    expect(moved.lectures).toEqual([expect.objectContaining({ id: lectureId, moduleId: fresh, revision: 2, publishedRevision: 1, removable: false })])
    const afterMove = (await json(await staffAuthor(`/learnings/${learningId}`))).workspace
    expect(afterMove.modules).toContainEqual(expect.objectContaining({ id: fresh, removable: false }))
    expect(await json(await staffAuthor(`/modules/${fresh}`, 'DELETE'), 409)).toEqual({ error: 'management_conflict' })
    expect(await json(await staffAuthor(`/modules/${moduleId}`, 'DELETE'), 409)).toEqual({ error: 'management_conflict' })
    expect((await call(lecturePath, { cookie: reader.cookie })).status).toBe(200)
    expect((await json(await staffAuthor(`/lectures/${lectureId}`, 'PATCH', { action: 'withdraw', revision: 2 }))).lecture)
      .toMatchObject({ publishedRevision: null, removable: true })
    const afterWithdraw = (await json(await staffAuthor(`/learnings/${learningId}`))).workspace
    expect(afterWithdraw.modules).toContainEqual(expect.objectContaining({ id: moduleId, removable: false }))
    await expectStatus(staffAuthor(`/lectures/${lectureId}`, 'DELETE'), 204)
    expect((await staffAuthor(`/lectures/${lectureId}`, 'DELETE')).status).toBe(404)
    // The learner's board on the lecture goes with it.
    expect(await count('SELECT COUNT(*) AS count FROM learning_boards WHERE id = ?', lectureBoard)).toBe(0)
    // The learner's conversation about the deleted lecture stays in the learning without an anchor.
    expect((await json(await call(conversationPath(chat), { cookie: reader.cookie }))).conversation)
      .toMatchObject({ id: chat, place: { learningId, lectureId: null } })
    await expectStatus(staffAuthor(`/modules/${fresh}`, 'DELETE'), 204)
    await expectStatus(staffAuthor(`/learnings/${learningId}`, 'PATCH', { action: 'withdraw', revision: 0 }), 200)
    // A withdrawn learning still holds a published module; the learning goes with it.
    await expectStatus(staffAuthor(`/learnings/${learningId}`, 'DELETE'), 204)
    expect(await count('SELECT COUNT(*) AS count FROM learning_modules WHERE learning_id = ?', learningId)).toBe(0)

    const actions = (await auditEvents(staff.cookie)).map((event: { action: string }) => event.action)
    expect(actions).toEqual(expect.arrayContaining(['learning.created', 'module.created', 'lecture.created', 'lecture.lesson_written',
      'learning.published', 'module.published', 'lecture.published', 'lecture.withdrawn', 'lecture.deleted', 'learning.withdrawn', 'learning.deleted']))
    expect(actions).toContain('module.deleted')
  })
})

describe('lesson saves', () => {
  it('save a valid lesson at its revision and answer what the checks find in it', async () => {
    const { author: staffAuthor, lectureId, revision, lesson } = await lectureFixture()
    // A second label laid over the first is valid, and warned about by id.
    const crowded = sampleLesson({ id: 'secondary', region: 'figure', box: { x: 20, y: 12, width: 30, height: 10 }, kind: 'label', text: 'Secondary', color: 'blue' })
    const saved = await json(await staffAuthor(`/lectures/${lectureId}/lesson`, 'PUT', lessonSave(revision, crowded)))
    expect(saved).toEqual({ revision: revision + 1, problems: [{ code: 'objects_overlap', page: 'p1', step: 's4', objects: ['primary', 'secondary'], message: expect.any(String) }] })
    const checks = `/lectures/${lectureId}/checks`
    expect(await json(await staffAuthor(checks))).toEqual({ ...saved, nextCursor: null })
    expect(await draftLecture(staffAuthor, lectureId)).toMatchObject({ revision: revision + 1, lesson: crowded, narration: null })
    // A stale revision changes nothing.
    expect(await json(await staffAuthor(`/lectures/${lectureId}/lesson`, 'PUT', lessonSave(revision, lesson)), 409)).toEqual({ error: 'management_conflict' })
    expect((await json(await staffAuthor(`/lectures/${lectureId}/lesson`, 'PUT', lessonSave(revision + 1, lesson)))).problems).toEqual([])
  })

  it('refuse an invalid page with the path of each problem', async () => {
    const { author: staffAuthor, lectureId, revision } = await lectureFixture()
    const broken = sampleLesson()
    firstPage(broken).steps[1]!.ops.push({ op: 'erase', id: 'missing' })
    firstPage(broken).objects[1] = { ...firstPage(broken).objects[1]!, region: 'nowhere' }
    const { error, issues } = await json(await staffAuthor(`/lectures/${lectureId}/lesson`, 'PUT', lessonSave(revision, broken)), 400)
    expect(error).toBe('invalid_request')
    expect(issues).toEqual(expect.arrayContaining([expect.stringMatching(/^pages\.0\.objects\.1\.region: /), expect.stringMatching(/^pages\.0\.steps\.1\.ops\.2: /)]))
    const long = sampleLesson()
    firstPage(long).objects[0] = { id: 'title', region: 'notes', kind: 'heading', text: 'x'.repeat(boardObjectLimits.headingChars + 1) }
    expect((await json(await staffAuthor(`/lectures/${lectureId}/lesson`, 'PUT', lessonSave(revision, long)), 400)).issues)
      .toEqual([expect.stringMatching(/^pages\.0\.objects\.0\.text: /)])
    expect((await json(await staffAuthor(`/lectures/${lectureId}`))).lecture.revision).toBe(revision)
  })

  it('show only images uploaded to the lecture, described or marked decorative', async () => {
    const { staff, author: staffAuthor, lectureId, lectureInput, revision } = await lectureFixture()
    const unknown = newId()
    expect(await json(await staffAuthor(`/lectures/${lectureId}/lesson`, 'PUT', lessonSave(revision, sampleLesson(lessonImage(unknown)))), 409))
      .toEqual({ error: 'lesson_media_unknown', media: [unknown] })
    const image = newId()
    await expectStatus(upload(`${api}/learning/authoring/lectures/${lectureId}/media/${image}`, staff.cookie, 'image/png', png, 'PUT'), 204)
    await expectStatus(staffAuthor(`/lectures/${lectureId}/lesson`, 'PUT', lessonSave(revision, sampleLesson(lessonImage(image)))), 200)
    const lecture = await draftLecture(staffAuthor, lectureId)
    expect(firstPage(lecture.lesson!).objects.at(-1)).toMatchObject({ kind: 'image', media: image })
    // An image needs alt text, or is marked as decoration, never both.
    const { alt: _alt, ...bare } = lessonImage(image) as Extract<LessonObject, { kind: 'image' }>
    expect((await json(await staffAuthor(`/lectures/${lectureId}/lesson`, 'PUT', lessonSave(revision + 1, sampleLesson(bare))), 400)).issues)
      .toEqual([expect.stringMatching(/^pages\.0\.objects\.3\.alt: /)])
    expect((await json(await staffAuthor(`/lectures/${lectureId}/lesson`, 'PUT', lessonSave(revision + 1, sampleLesson({ ...lessonImage(image), decorative: true } as LessonObject))), 400)).issues)
      .toEqual([expect.stringMatching(/^pages\.0\.objects\.3\.alt: /)])
    await expectStatus(staffAuthor(`/lectures/${lectureId}/lesson`, 'PUT', lessonSave(revision + 1, sampleLesson({ ...bare, decorative: true } as LessonObject))), 200)
    // An image of another lecture is not this lecture's to show.
    const other = newId()
    await expectStatus(staffAuthor(`/lectures/${other}`, 'PUT', lectureInput), 200)
    expect(await json(await staffAuthor(`/lectures/${other}/lesson`, 'PUT', lessonSave(0, sampleLesson(lessonImage(image)))), 409))
      .toEqual({ error: 'lesson_media_unknown', media: [image] })
    // Someone who cannot read the lecture learns nothing about its images.
    const outsider = await signedIn('lesson-outsider', { permissions: ['learning.view', 'learning.create'] })
    expect((await author(outsider.cookie, `/lectures/${lectureId}/lesson`, 'PUT', lessonSave(revision + 2, sampleLesson(lessonImage(unknown))))).status)
      .toBe(404)
  })

  it('hold animations beside images, each shown only by an object of its kind', async () => {
    const { staff, author: staffAuthor, lectureId, revision } = await lectureFixture()
    const media = (id: string) => `${api}/learning/authoring/lectures/${lectureId}/media/${id}`
    const motion = newId()
    await expectStatus(upload(media(motion), staff.cookie, 'application/json', lottie, 'PUT'), 204)
    // Bytes that are not of their declared type, or a type a lesson shows nothing of, are refused.
    await expectStatus(upload(media(newId()), staff.cookie, 'image/png', lottie, 'PUT'), 400)
    await expectStatus(upload(media(newId()), staff.cookie, 'application/json', png, 'PUT'), 400)
    await expectStatus(upload(media(newId()), staff.cookie, 'image/svg+xml', new TextEncoder().encode('<svg/>'), 'PUT'), 400)
    // An animation shows through an animation object only, as an image does through an image object.
    expect(await json(await staffAuthor(`/lectures/${lectureId}/lesson`, 'PUT', lessonSave(revision, sampleLesson(lessonImage(motion)))), 409))
      .toEqual({ error: 'lesson_media_unknown', media: [motion] })
    await expectStatus(staffAuthor(`/lectures/${lectureId}/lesson`, 'PUT', lessonSave(revision, sampleLesson(lessonAnimation(motion)))), 200)
    const served = await call(media(motion), { cookie: staff.cookie })
    expect(served.headers.get('Content-Type')).toBe('application/json')
    expect(new Uint8Array(await served.arrayBuffer())).toEqual(lottie)
    // The same id cannot be stored again as another kind of file.
    await expectStatus(upload(media(motion), staff.cookie, 'image/png', png, 'PUT'), 404)
  })

  it('save a lesson of sixty pages page by page, publish it, and serve it whole to learners', async () => {
    const fixture = await lectureFixture()
    const { author: staffAuthor, learningId, lectureId } = fixture
    const reader = await signedIn('sixty-pages-reader', { permissions: ['learning.view'] })
    const lecturePath = `${api}/learning/learnings/${learningId}/lectures/${lectureId}`
    const lesson = manyPages(60)
    let revision = fixture.revision
    for (const [index, page] of lesson.pages.entries()) {
      const save = { revision, lang: lesson.lang, order: lesson.pages.slice(0, index + 1).map(item => item.id), pages: [page] }
      revision = (await json(await staffAuthor(`/lectures/${lectureId}/lesson`, 'PUT', save))).revision
    }
    expect(revision).toBe(fixture.revision + 60)
    // The editor reads the draft a page of pages at a time, each naming the draft revision it was read at.
    const firstRead = await json(await staffAuthor(`/lectures/${lectureId}`))
    expect(firstRead.lecture.lesson).toEqual({ lang: lesson.lang, version: lesson.version })
    expect(firstRead.lesson).toMatchObject({ revision, pages: lesson.pages.slice(0, pageLimits.lessonPages), nextCursor: expect.any(String) })
    await expectStatus(staffAuthor(`/lectures/${lectureId}/lesson`), 400)
    expect((await draftLecture(staffAuthor, lectureId)).lesson).toEqual(lesson)
    // Publishing needs every step's narration, which the author prepares in rounds.
    while ((await json(await staffAuthor(`/lectures/${lectureId}/narration`, 'POST'))).remaining);
    await fixture.publishAll(revision)
    const collection = (await env.DB.prepare('SELECT collection_id FROM learnings WHERE id = ?').bind(learningId).first<string>('collection_id'))!
    await expectStatus(manage(fixture.staff.cookie, `/collections/${collection}`, 'PATCH', { action: 'publish', revision: 0 }), 200)
    const { lecture, pages } = await wholeLecture(lecturePath, reader.cookie)
    const { pages: learnerPages, ...header } = learnerLesson(lesson)
    expect({ ...lecture.lesson, pages }).toEqual({ ...header, pages: learnerPages })
    expect(await count("SELECT COUNT(*) AS count FROM lecture_pages WHERE lecture_id = ? AND copy = 'publication'", lectureId)).toBe(60)

    // A save that keeps every page but the last two leaves the rest as they were; the publication keeps its sixty pages.
    const kept = lesson.pages.slice(0, 58)
    expect((await json(await staffAuthor(`/lectures/${lectureId}/lesson`, 'PUT', { revision, lang: 'en', order: kept.map(page => page.id), pages: [] }))).revision).toBe(revision + 1)
    expect((await draftLecture(staffAuthor, lectureId)).lesson!.pages).toEqual(kept)
    // A page read past a change names the revision it was read at, so the editor reads the draft again from the start.
    expect((await json(await staffAuthor(`/lectures/${lectureId}/lesson?cursor=${firstRead.lesson.nextCursor}`))).revision).toBe(revision + 1)
    expect((await wholeLecture(lecturePath, reader.cookie)).pages).toHaveLength(60)
  })

  it('refuse a save that orders a page it lacks, repeats an id across pages, or outgrows its body', async () => {
    const { author: staffAuthor, lectureId, revision } = await lectureFixture()
    const [first, second] = manyPages(2).pages as [LessonPage, LessonPage]
    expect(await json(await staffAuthor(`/lectures/${lectureId}/lesson`, 'PUT', { revision, lang: 'en', order: ['p1', 'absent'], pages: [] }), 409))
      .toEqual({ error: 'lesson_page_unknown', pages: ['absent'] })
    // `p1` holds the sample lesson's objects; a new page reusing one of its ids clashes with the page that is kept.
    const clash = { ...second, objects: [{ ...second.objects[0]!, id: 'title' }], steps: [{ ...second.steps[0]!, ops: [{ op: 'add' as const, id: 'title' }] }] }
    expect(await json(await staffAuthor(`/lectures/${lectureId}/lesson`, 'PUT', { revision, lang: 'en', order: ['p1', clash.id], pages: [clash] }), 409))
      .toEqual({ error: 'lesson_id_taken', ids: ['title'] })
    // Replacing `p1` with another page frees its ids.
    await expectStatus(staffAuthor(`/lectures/${lectureId}/lesson`, 'PUT', { revision, lang: 'en', order: [first.id, clash.id], pages: [first, clash] }), 200)
    const huge = { ...first, objects: [{ ...first.objects[0]!, kind: 'text', text: 'x'.repeat(boardObjectLimits.textChars) }] }
    const oversized = { revision: revision + 1, lang: 'en', order: [first.id], pages: Array.from({ length: 40 }, () => huge) }
    expect(await json(await staffAuthor(`/lectures/${lectureId}/lesson`, 'PUT', oversized), 413))
      .toEqual({ error: 'lesson_too_large', maxBytes: requestBodyLimits.lesson })
  })

  it('take a question with long options and a plot of a thousand points inside a lesson', async () => {
    const { author: staffAuthor, lectureId, revision } = await lectureFixture()
    const option = (id: string, correct: boolean) => ({ id, text: `${id}: ${'a long worked option '.repeat(15).trim()}`, correct, feedback: 'Because. '.repeat(40).trim() })
    const lesson = sampleLesson(
      { id: 'long', region: 'notes', kind: 'question', item: { prompt: 'Which holds? '.repeat(60).trim(),
        interaction: { kind: 'choice', multiple: false, options: ['a', 'b', 'c', 'd', 'e', 'f'].map((id, index) => option(id, index === 0)) } } },
      { id: 'data', region: 'figure', box: { x: 0, y: 30, width: 60, height: 60 }, kind: 'plot', x: [0, 1000], alt: 'Measured data', grid: false,
        graphs: [{ points: Array.from({ length: 1000 }, (_, index) => [index, Math.sin(index / 50)] as [number, number]), color: 'blue', joined: true }] },
    )
    await expectStatus(staffAuthor(`/lectures/${lectureId}/lesson`, 'PUT', lessonSave(revision, lesson)), 200)
    expect((await draftLecture(staffAuthor, lectureId)).lesson).toEqual(lesson)
  })
})

/** A lesson of `count` pages, each with its own heading and one narrated step, ids unique across the lesson. */
function manyPages(count: number): LessonDocument {
  return {
    version: 1, lang: 'en',
    pages: Array.from({ length: count }, (_, index) => ({
      id: `page-${index}`, regions: [{ id: `notes-${index}`, kind: 'flow' as const, box: { x: 0, y: 0, width: 100, height: 100 } }],
      objects: [{ id: `heading-${index}`, region: `notes-${index}`, kind: 'heading' as const, text: `Part ${index + 1}` }],
      steps: [{ id: `step-${index}`, say: `Part ${index + 1} begins here.`, ops: [{ op: 'add' as const, id: `heading-${index}` }] }],
    })),
  }
}
