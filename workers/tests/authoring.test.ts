import { env } from 'cloudflare:workers'
import {
  boardObjectLimits, learnerQuotaDefaults, learningLimits, newId, pageLimits, requestBodyLimits, type AuthoredLecture, type AuthoredModule, type LessonDocument, type LessonObject, type LessonPage, type ManagedLearning,
} from '@testready/shared'
import { describe, expect, it } from 'vitest'
import { AuthoringSources } from '../src/learning/authoring-sources'
import type { RequestContext } from '../src/platform/http'
import { call, expectStatus, json, streamStatus, upload } from './helpers/api'
import { authorOf, citedMaterial, draftLecture, lectureFixture, type Author } from './helpers/authoring'
import { count, practiceSetSave, question, sql } from './helpers/fixtures'
import { firstPage, lessonAnimation, lessonImage, lessonSave, lottie, sampleLesson } from './helpers/lessons'
import { saveMaterial } from './helpers/materials'
import { organization } from './helpers/organizations'
import { tutorImage } from './helpers/tutor'

const png = Uint8Array.from(atob(tutorImage.split(',')[1]!), character => character.charCodeAt(0))
const workspaceOf = async (author: Author, learning: string) => (await json(await author(`/learnings/${learning}`))).workspace
/** Orders a syllabus: `modules` in order, each with the lectures to sit in it, at the revisions the editor lists now. */
async function order(author: Author, learning: string, modules: [string, string[]][]) {
  const workspace = await workspaceOf(author, learning)
  const at = (items: { id: string; revision: number }[], id: string) => ({ id, revision: items.find(item => item.id === id)!.revision })
  return author(`/learnings/${learning}/syllabus`, 'PUT', { modules: modules.map(([module, lectures]) => ({ ...at(workspace.modules, module), lectures: lectures.map(lecture => at(workspace.lectures, lecture)) })) })
}
/** A released practice set of `collection`. */
async function releasedSet(org: Awaited<ReturnType<typeof organization>>, collectionId: string, examOnly = false) {
  const [setId, asked] = [newId(), question('Asked')]
  await expectStatus(org.call(org.owner, `/practice-sets/${setId}`, 'PUT', practiceSetSave({ collectionId, title: 'Bank', examOnly, questions: [asked], revision: null })), 200)
  await expectStatus(org.call(org.owner, `/practice-sets/${setId}/publication`, 'PUT', { revision: 0 }), 200)
  return { setId, version: 1, questionIds: [asked.id] }
}

describe('staff learnings', () => {
  it('are written by whoever may write there, and say where each part stands and who changed it', async () => {
    const { org, collection, author, learning, module, lecture, lectureDetails, publish } = await lectureFixture()
    const [writer, publisher, reader, learner] = [await org.member('writer'), await org.member('publisher'), await org.member('reader'), await org.member('learner', 'learner')]
    await org.give(writer.id, 'author', learning)
    await org.give(publisher.id, 'publisher', collection)
    const { id: readOnly } = await json(await org.call(org.owner, '/roles', 'POST', { name: 'Reader', permissions: ['content.read'] }), 201)
    await org.give(reader.id, readOnly, collection)
    const save = (who: Author, body: object = {}) => who(`/lectures/${lecture}`, 'PUT', { ...lectureDetails, title: 'Rewritten', revision: 1, ...body })
    expect((await save(authorOf(org, learner))).status).toBe(404)
    expect((await save(authorOf(org, reader))).status).toBe(403)
    expect((await json(await save(authorOf(org, writer)))).lecture).toMatchObject({
      title: 'Rewritten', revision: 2, state: 'draft', pages: 1, removable: true, changed: { by: { id: writer.id, name: 'writer' }, agent: null },
    })
    // Too late: the answer holds the lecture as it is now.
    expect(await json(await save(author), 409)).toMatchObject({ error: 'management_conflict', current: { title: 'Rewritten', revision: 2 } })
    expect((await workspaceOf(authorOf(org, writer), learning)).can).toEqual({ edit: true, publish: false, narrate: true, previewGuide: true })
    expect((await workspaceOf(authorOf(org, publisher), learning)).can).toEqual({ edit: false, publish: true, narrate: false, previewGuide: false })

    // The parts go live together: whoever may publish there chooses them, and learners' states follow.
    const items = [['learning', learning, 0], ['module', module, 0], ['lecture', lecture, 2]] as const
    const publishAs = (who: Author) => who(`/learnings/${learning}/publication`, 'PUT', { items: items.map(([kind, id, revision]) => ({ kind, id, revision })) })
    expect((await publishAs(authorOf(org, writer))).status).toBe(403)
    expect((await publishAs(authorOf(org, learner))).status).toBe(404)
    for (let times = 0; times < 2; times++) {
      const parts = await json(await publishAs(authorOf(org, publisher)))
      expect([parts.learning.state, parts.modules[0].state, parts.lectures[0].state, parts.guide]).toEqual(['published', 'published', 'published', null])
    }
    expect((await org.audited()).filter(entry => entry.action.endsWith('.published') && entry.actor === publisher.id).map(entry => [entry.action, entry.target])).toEqual(
      [['learning.published', learning], ['module.published', module], ['lecture.published', lecture]])
    // Someone who works on this learning alone finds it from its collection, and nothing else there.
    await lectureFixture({}, org, collection)
    const found = async (who: typeof writer): Promise<ManagedLearning[]> => (await json(await org.call(who, `/collections/${collection}/learnings`))).items
    expect((await json(await org.call(writer, '/collections'))).items).toMatchObject([{ id: collection, can: [] }])
    expect((await org.call(writer, `/collections/${collection}/materials`)).status).toBe(404)
    expect((await found(writer)).map(entry => entry.id)).toEqual([learning])
    expect([(await json(await org.call(learner, '/collections'))).items, await found(learner)]).toEqual([[], []])
    const listed = (await found(publisher)).filter(entry => entry.id === learning)
    expect(listed).toMatchObject([{ id: learning, title: 'Foundations', state: 'published', lectures: 1, publishedLectures: 1, can: ['content.read', 'content.publish'] }])

    await expectStatus(author(`/lectures/${lecture}`, 'PUT', { ...lectureDetails, title: 'Again', revision: 2 }), 200)
    expect((await workspaceOf(author, learning)).lectures[0]).toMatchObject({ state: 'changed', publishedRevision: 2 })
    expect((await json(await author(`/lectures/${lecture}/publication`, 'DELETE'))).lectures[0]).toMatchObject({ state: 'draft', publishedRevision: null })
    await expectStatus(author(`/lectures/${lecture}/publication`, 'DELETE'), 200)
    expect((await authorOf(org, writer)(`/lectures/${lecture}/publication`, 'DELETE')).status).toBe(403)
    await expectStatus(publish(['lecture', lecture, 3]), 200)
  })

  it('publish all of what was chosen or nothing, naming each problem', async () => {
    const { org, collection, author, learning, module, lecture, addLecture, publish } = await lectureFixture()
    const bare = await addLecture('No lesson yet')
    expect(await json(await publish(['learning', learning, 0], ['module', module, 0], ['lecture', lecture, 1], ['lecture', bare, 0]), 409)).toEqual({
      error: 'not_ready', problems: [{ code: 'no_lesson', item: { kind: 'lecture', id: bare, title: 'No lesson yet' } }] })
    expect((await workspaceOf(author, learning)).learning.state).toBe('draft')
    // One that moved on since the page read it stops them all, and comes back as it is.
    expect(await json(await publish(['learning', learning, 0], ['lecture', lecture, 0]), 409)).toMatchObject({ error: 'management_conflict', current: { lectures: [{ id: lecture, revision: 1 }, { id: bare }] } })
    // A part of another learning is no part of this one.
    const other = await lectureFixture({}, org, collection)
    expect((await publish(['lecture', other.lecture, 1])).status).toBe(409)
    expect((await publish(['learning', other.learning, 0])).status).toBe(409)
    expect((await workspaceOf(author, learning)).learning.state).toBe('draft')
  })

  it('cap the syllabus, and keep lectures in modules of their own learning', async () => {
    const fixture = await lectureFixture()
    const { org, author, learning, module, lecture, lectureDetails, addLecture } = fixture
    const other = await lectureFixture({}, org, fixture.collection)
    expect(await json(await author(`/lectures/${newId()}`, 'PUT', { ...lectureDetails, moduleId: other.module, revision: null }), 409)).toEqual({ error: 'source_unavailable' })
    // A module belongs to the learning it was made in: saving it under another learning changes nothing.
    expect((await author(`/modules/${other.module}`, 'PUT', { learningId: learning, title: 'Moved', description: '', revision: 0 })).status).toBe(409)
    // A new module or lecture comes last; a lecture save keeps its module and place.
    const second = newId()
    expect((await json(await author(`/modules/${second}`, 'PUT', { learningId: learning, title: 'Second', description: '', revision: null }))).module).toMatchObject({ id: second, position: 2 })
    const added = await addLecture()
    expect((await author(`/lectures/${added}`, 'PUT', { ...lectureDetails, moduleId: second, revision: 0 })).status).toBe(400)
    expect((await json(await author(`/lectures/${added}`, 'PUT', { ...lectureDetails, title: 'Renamed', revision: 0 }))).lecture).toMatchObject({ moduleId: module, position: 2, revision: 1 })
    // The order numbers modules and lectures and moves lectures between modules, in one change; only what moved gets a new revision.
    const ordered = await json(await order(author, learning, [[second, [added]], [module, [lecture]]]))
    expect(ordered.modules.map((entry: AuthoredModule) => [entry.id, entry.position, entry.revision])).toEqual([[second, 1, 1], [module, 2, 1]])
    expect(ordered.lectures.map((entry: AuthoredLecture) => [entry.id, entry.moduleId, entry.position, entry.revision])).toEqual([[added, second, 1, 2], [lecture, module, 1, 1]])
    // A list that leaves out an item, adds another learning's module or names a stale revision changes nothing.
    const put = (modules: object[], who = author) => who(`/learnings/${learning}/syllabus`, 'PUT', { modules })
    const current = [{ id: second, revision: 1, lectures: [{ id: added, revision: 2 }] }, { id: module, revision: 1, lectures: [{ id: lecture, revision: 1 }] }]
    for (const wrong of [current.slice(0, 1), [...current, { id: other.module, revision: 0, lectures: [] }], [{ ...current[0]!, revision: 0 }, current[1]!]]) {
      expect(await json(await put(wrong), 409)).toMatchObject({ error: 'management_conflict', current: { modules: [{ id: second }, { id: module }] } })
    }
    expect((await put([...current, current[0]!])).status).toBe(400)
    expect((await put(current, authorOf(org, await org.member('learner', 'learner')))).status).toBe(404)
    expect((await json(await put(current))).modules.map((entry: AuthoredModule) => entry.revision)).toEqual([1, 1])
    const modules = JSON.stringify(Array.from({ length: learningLimits.modules - 2 }, () => newId()))
    await sql(`INSERT INTO resources (organization_id, id, kind, parent_id) SELECT ?1, value, 'module', ?2 FROM json_each(?3)`, org.id, learning, modules)
    await sql(`INSERT INTO learning_modules (organization_id, id, learning_id, draft) SELECT ?1, value, ?2, '{}' FROM json_each(?3)`, org.id, learning, modules)
    expect(await json(await author(`/modules/${newId()}`, 'PUT', { learningId: learning, title: 'Too many', description: '', revision: null }), 409)).toEqual({ error: 'syllabus_limit' })
  })

  it('cite and ask only what their own collection holds, and go on being saved once a source is republished', async () => {
    const org = await organization()
    const [physics, maths] = [await org.collection('Physics'), await org.collection('Maths')]
    const [mine, theirs] = [await citedMaterial(org, physics, 'Winding text.'), await citedMaterial(org, maths, 'Elsewhere.')]
    const { author, learning, lecture, learningDetails, lectureDetails, lesson, publish, module } = await lectureFixture({ references: mine }, org, physics)
    const refused = { error: 'source_unavailable' }
    expect(await json(await author(`/learnings/${learning}`, 'PUT', { ...learningDetails, references: theirs, revision: 0 }), 409)).toEqual(refused)
    expect(await json(await author(`/lectures/${lecture}`, 'PUT', { ...lectureDetails, references: theirs, revision: 1 }), 409)).toEqual(refused)
    const citing = (cites: object[]) => ({ ...lesson, pages: [{ ...firstPage(lesson), objects: firstPage(lesson).objects.map((object, index) => index ? object : { ...object, cites }) }] }) as LessonDocument
    expect(await json(await author(`/lectures/${lecture}/lesson`, 'PUT', lessonSave(1, citing(theirs))), 409)).toEqual(refused)
    await expectStatus(author(`/lectures/${lecture}/lesson`, 'PUT', lessonSave(1, citing(mine))), 200)
    const [bank, foreign, exam] = [await releasedSet(org, physics), await releasedSet(org, maths), await releasedSet(org, physics, true)]
    for (const practice of [foreign, exam, { ...bank, questionIds: [newId()] }]) expect(await json(await author(`/lectures/${lecture}`, 'PUT', { ...lectureDetails, practice, revision: 2 }), 409)).toEqual(refused)
    await expectStatus(author(`/lectures/${lecture}`, 'PUT', { ...lectureDetails, practice: bank, revision: 2 }), 200)
    const workspace = await workspaceOf(author, learning)
    expect([workspace.materials.map((entry: { id: string }) => entry.id), workspace.practiceSets, workspace.cited]).toEqual([[mine[0]!.materialId], [{ setId: bank.setId, version: 1, title: 'Bank' }], [{ ...mine[0]!, locator: 'Page 1' }]])

    // The material is republished, so what they cite is of a revision past. Their authors go on: only a new source must be there.
    await expectStatus(saveMaterial(org, org.owner, mine[0]!.materialId, { collectionId: physics, title: 'Reference', edition: 'Second', sourceUrl: '', practiceSetIds: [], file: null, sections: [] }, 0), 200)
    await expectStatus(org.call(org.owner, `/materials/${mine[0]!.materialId}/publication`, 'PUT', { revision: 1 }), 200)
    expect((await workspaceOf(author, learning)).cited).toEqual([])
    await expectStatus(author(`/learnings/${learning}`, 'PUT', { ...learningDetails, title: 'Renamed', revision: 0 }), 200)
    await expectStatus(author(`/lectures/${lecture}`, 'PUT', { ...lectureDetails, title: 'Renamed', practice: bank, revision: 3 }), 200)
    await expectStatus(author(`/lectures/${lecture}/lesson`, 'PUT', lessonSave(4, { ...citing(mine), lang: 'en-GB' })), 200)
    expect(await json(await author(`/lectures/${lecture}`, 'PUT', { ...lectureDetails, references: [...mine, { ...mine[0]!, sectionId: newId() }], practice: bank, revision: 5 }), 409)).toEqual(refused)
    await expectStatus(publish(['learning', learning, 1], ['module', module, 0], ['lecture', lecture, 5]), 200)
  })

  it('read a draft saved back to what learners see as published, without publishing it again', async () => {
    const { author, learning, module, lecture, learningDetails, moduleDetails, lectureDetails, lesson, publishAll } = await lectureFixture()
    await publishAll()
    const lectureNow = async () => (await json(await author(`/lectures/${lecture}`))).lecture
    expect((await json(await author(`/lectures/${lecture}`, 'PUT', { ...lectureDetails, title: 'Edited', revision: 1 }))).lecture).toMatchObject({ state: 'changed', publishedRevision: 1 })
    expect((await json(await author(`/lectures/${lecture}`, 'PUT', { ...lectureDetails, revision: 2 }))).lecture).toMatchObject({ state: 'published', revision: 3, publishedRevision: 3 })
    await expectStatus(author(`/lectures/${lecture}/lesson`, 'PUT', lessonSave(3, { ...lesson, lang: 'en-GB' })), 200)
    expect(await lectureNow()).toMatchObject({ state: 'changed', publishedRevision: 1 })
    await expectStatus(author(`/lectures/${lecture}/lesson`, 'PUT', lessonSave(4, lesson)), 200)
    expect(await lectureNow()).toMatchObject({ state: 'published', revision: 5 })
    await expectStatus(author(`/modules/${module}`, 'PUT', { ...moduleDetails, title: 'Edited', revision: 0 }), 200)
    expect((await json(await author(`/modules/${module}`, 'PUT', { ...moduleDetails, revision: 1 }))).module.state).toBe('published')
    await expectStatus(author(`/learnings/${learning}`, 'PUT', { ...learningDetails, description: 'Edited', revision: 0 }), 200)
    expect((await json(await author(`/learnings/${learning}`, 'PUT', { ...learningDetails, revision: 1 }))).learning.state).toBe('published')
  })

  it('are deleted once nothing learners see goes with them, with what learners kept there', async () => {
    const { org, author, learning, module, lecture, publishAll } = await lectureFixture()
    await publishAll()
    const alice = await org.member('alice', 'learner')
    const board = newId()
    await sql(`INSERT INTO resources (organization_id, id, kind, parent_id) VALUES (?, ?, 'board', ?)`, org.id, board, alice.id)
    await sql('INSERT INTO boards (organization_id, id, member_id, learning_id, lecture_id, updated_at) VALUES (?, ?, ?, ?, ?, 0)', org.id, board, alice.id, learning, lecture)
    const chat = newId()
    await sql(`INSERT INTO tutor_conversations (organization_id, id, member_id, kind, learning_id, lecture_id, title, updated_at) VALUES (?, ?, ?, 'learning', ?, ?, 'About it', 1)`, org.id, chat, alice.id, learning, lecture)
    const paths = [`/lectures/${lecture}`, `/modules/${module}`, `/learnings/${learning}`]
    for (const path of paths) expect((await author(path, 'DELETE')).status, path).toBe(409)
    for (const path of paths) expect((await authorOf(org, alice)(path, 'DELETE')).status, path).toBe(404)
    // A draft moved elsewhere keeps the module it is published in from going, and the module it moved to.
    const fresh = newId()
    await expectStatus(author(`/modules/${fresh}`, 'PUT', { learningId: learning, title: 'New', description: '', revision: null }), 200)
    expect((await json(await order(author, learning, [[module, []], [fresh, [lecture]]]))).lectures).toMatchObject([{ moduleId: fresh, state: 'changed', removable: false }])
    for (const id of [fresh, module]) expect((await author(`/modules/${id}`, 'DELETE')).status).toBe(409)
    expect((await json(await author(`/lectures/${lecture}/publication`, 'DELETE'))).lectures[0]).toMatchObject({ state: 'draft', removable: true })
    await expectStatus(author(`/lectures/${lecture}`, 'DELETE'), 204)
    expect((await author(`/lectures/${lecture}`, 'DELETE')).status).toBe(404)
    expect(await count('SELECT COUNT(*) AS count FROM boards WHERE id = ?', board)).toBe(0)
    expect(await env.DB.prepare('SELECT learning_id AS learning, lecture_id AS lecture FROM tutor_conversations WHERE id = ?').bind(chat).first()).toEqual({ learning, lecture: null })
    await expectStatus(author(`/learnings/${learning}/publication`, 'DELETE'), 200)
    // A withdrawn learning still holds a published module, which goes with it.
    await expectStatus(author(`/learnings/${learning}`, 'DELETE'), 204)
    expect(await count('SELECT COUNT(*) AS count FROM resources WHERE id IN (?, ?, ?)', learning, module, fresh)).toBe(0)
    expect((await org.audited()).map(entry => entry.action)).toEqual(expect.arrayContaining(['lecture.withdrawn', 'lecture.deleted', 'learning.withdrawn', 'learning.deleted']))
  })

  it('have a tutor guide of their own, published with them', async () => {
    const { org, author, learning, publish } = await lectureFixture()
    const guide = (revision: number | null, instructions = 'Ask first.', who = author) => who(`/learnings/${learning}/guide`, 'PUT', { instructions, revision })
    expect((await json(await guide(null))).guide).toMatchObject({ instructions: 'Ask first.', revision: 0, state: 'draft' })
    expect(await json(await guide(null, 'Other'), 409)).toMatchObject({ error: 'management_conflict', current: { instructions: 'Ask first.' } })
    expect((await guide(0, 'Mine', authorOf(org, await org.member('learner', 'learner')))).status).toBe(404)
    expect((await json(await publish(['guide', learning, 0]))).guide.state).toBe('published')
    expect((await json(await guide(0, 'Then explain.'))).guide.state).toBe('changed')
    expect((await json(await author(`/learnings/${learning}/guide/publication`, 'DELETE'))).guide.state).toBe('draft')
  })
})

describe('own learnings', () => {
  /** An open collection whose members make learnings of their own, and Alice, who does. */
  async function making() {
    const org = await organization()
    const collection = await org.collection('Physics')
    await org.open(collection)
    const { id: maker } = await json(await org.call(org.owner, '/roles', 'POST', { name: 'Maker', permissions: ['learning.view', 'learning.create'] }), 201)
    const alice = await org.member('alice', maker)
    const mine = authorOf(org, alice)
    const create = (who = mine, id = newId(), body: object = {}) => who(`/learnings/${id}`, 'PUT', { title: 'Mine', description: '', references: [], collectionId: collection, owned: true, revision: null, ...body })
    return { org, collection, alice, mine, create, maker }
  }

  it('are private to their member and live as they are saved', async () => {
    const { org, collection, mine, create, maker } = await making()
    const [learning, module, lecture] = [newId(), newId(), newId()]
    expect((await json(await create(mine, learning))).learning).toMatchObject({ owned: true, state: 'published', removable: true, changed: null })
    await expectStatus(create(mine, learning), 200)
    await expectStatus(mine(`/modules/${module}`, 'PUT', { learningId: learning, title: 'Week 1', description: '', revision: null }), 200)
    const details = { learningId: learning, title: 'Ratios', objectives: '', references: [], practice: null }
    // A lecture without a lesson is no lecture yet; with its first page it is live.
    expect((await json(await mine(`/lectures/${lecture}`, 'PUT', { ...details, moduleId: module, revision: null }))).lecture.state).toBe('draft')
    await expectStatus(mine(`/lectures/${lecture}/lesson`, 'PUT', lessonSave(0, sampleLesson())), 200)
    expect((await workspaceOf(mine, learning)).lectures[0]).toMatchObject({ state: 'published', revision: 1 })
    expect((await workspaceOf(mine, learning)).can).toEqual({ edit: true, publish: false, narrate: false, previewGuide: false })
    // Nobody else reads or changes it, staff and owner included, and staff's list leaves it out.
    const bob = await org.member('bob', maker)
    for (const who of [org.owner, bob]) {
      const other = authorOf(org, who)
      expect((await other(`/learnings/${learning}`)).status).toBe(404)
      expect((await other(`/lectures/${lecture}`, 'PUT', { ...details, title: 'Theirs', revision: 1 })).status).toBe(404)
      expect((await other(`/learnings/${learning}`, 'DELETE')).status).toBe(404)
    }
    expect((await json(await org.call(org.owner, `/collections/${collection}/learnings`))).items).toEqual([])
    expect((await org.audited()).filter(entry => /^(learning|module|lecture)\./.test(entry.action))).toEqual([])
    // Once the collection closes to them they cannot go on with it, and may still delete it.
    await org.open(collection, false)
    expect((await mine(`/learnings/${learning}`)).status).toBe(404)
    await expectStatus(mine(`/learnings/${learning}`, 'DELETE'), 204)
    expect(await count('SELECT COUNT(*) AS count FROM learning_lectures WHERE organization_id = ?', org.id)).toBe(0)
  })

  it('need the right to make them there, and stay within the member\'s quota', async () => {
    const { org, alice, mine, create, collection } = await making()
    const learner = authorOf(org, await org.member('learner', 'learner'))
    expect((await create(learner)).status).toBe(404)
    // Writing for others takes the right to write there.
    expect((await create(mine, newId(), { owned: false })).status).toBe(404)
    await expectStatus(org.call(org.owner, `/quotas/members/${alice.id}`, 'PUT', { quotas: { ...learnerQuotaDefaults, learnings: 1 }, expected: null }), 204)
    await org.open(collection, false)
    expect((await create()).status).toBe(404)
    await org.open(collection)
    await expectStatus(create(), 200)
    expect(await json(await create(), 409)).toEqual({ error: 'learning_limit', limit: 1, used: 1 })
  })
})

describe('lesson saves', () => {
  it('save a valid lesson at its revision and answer what the checks find in it', async () => {
    const { author, lecture, revision, lesson } = await lectureFixture()
    // A second label laid over the first is valid, and warned about by id.
    const crowded = sampleLesson({ id: 'secondary', region: 'figure', box: { x: 20, y: 12, width: 30, height: 10 }, kind: 'label', text: 'Secondary', color: 'blue' })
    const saved = await json(await author(`/lectures/${lecture}/lesson`, 'PUT', lessonSave(revision, crowded)))
    expect(saved).toEqual({ revision: revision + 1, problems: [{ code: 'objects_overlap', page: 'p1', step: 's4', objects: ['primary', 'secondary'], message: expect.any(String) }] })
    expect(await json(await author(`/lectures/${lecture}/checks`))).toEqual({ ...saved, nextCursor: null })
    expect(await draftLecture(author, lecture)).toMatchObject({ revision: revision + 1, lesson: crowded, narration: null })
    expect(await json(await author(`/lectures/${lecture}/lesson`, 'PUT', lessonSave(revision, lesson)), 409)).toMatchObject({ error: 'management_conflict', current: { revision: revision + 1 } })
    expect((await json(await author(`/lectures/${lecture}/lesson`, 'PUT', lessonSave(revision + 1, lesson)))).problems).toEqual([])
  })

  it('refuse an invalid page with the path of each problem', async () => {
    const { author, lecture, revision } = await lectureFixture()
    const broken = sampleLesson()
    firstPage(broken).steps[1]!.ops.push({ op: 'erase', id: 'missing' })
    firstPage(broken).objects[1] = { ...firstPage(broken).objects[1]!, region: 'nowhere' }
    const { error, issues } = await json(await author(`/lectures/${lecture}/lesson`, 'PUT', lessonSave(revision, broken)), 400)
    expect(error).toBe('invalid_request')
    expect(issues).toEqual(expect.arrayContaining([expect.stringMatching(/^pages\.0\.objects\.1\.region: /), expect.stringMatching(/^pages\.0\.steps\.1\.ops\.2: /)]))
    expect((await json(await author(`/lectures/${lecture}`))).lecture.revision).toBe(revision)
  })

  it('show only files uploaded to the lecture, each by an object of its kind', async () => {
    const { org, author, lecture, revision, addLecture } = await lectureFixture()
    const put = (file: string, bytes: Uint8Array, type = 'image/png', who = org.owner, of = lecture) => upload(org.path(`/authoring/lectures/${of}/media/${file}`), who.cookie, type, bytes, 'PUT')
    const save = (at: number, ...objects: LessonObject[]) => author(`/lectures/${lecture}/lesson`, 'PUT', lessonSave(at, sampleLesson(...objects)))
    const [image, motion, unknown] = [newId(), newId(), newId()]
    expect(await json(await save(revision, lessonImage(unknown)), 409)).toEqual({ error: 'lesson_media_unknown', media: [unknown] })
    expect(await streamStatus(put(image, png, 'image/png', await org.member('learner', 'learner')))).toBe(404)
    await expectStatus(put(image, png), 204)
    await expectStatus(put(motion, lottie, 'application/json'), 204)
    // Bytes that are not of their type, or of one a lesson shows nothing of; and the id of a file of another kind.
    expect(await streamStatus(put(newId(), lottie))).toBe(400)
    expect(await streamStatus(put(newId(), new TextEncoder().encode('<svg/>'), 'image/svg+xml'))).toBe(400)
    expect(await streamStatus(put(motion, png))).toBe(404)
    expect(await json(await save(revision, lessonImage(motion)), 409)).toEqual({ error: 'lesson_media_unknown', media: [motion] })
    await expectStatus(save(revision, lessonImage(image), lessonAnimation(motion)), 200)
    // An image needs alt text, or is marked as decoration, never both.
    const { alt: _alt, ...bare } = lessonImage(image) as Extract<LessonObject, { kind: 'image' }>
    expect((await json(await save(revision + 1, bare as LessonObject), 400)).issues).toEqual([expect.stringMatching(/^pages\.0\.objects\.3\.alt: /)])
    await expectStatus(save(revision + 1, { ...bare, decorative: true } as LessonObject), 200)
    // A file of another lecture is not this lecture's to show.
    const other = await addLecture()
    expect(await json(await author(`/lectures/${other}/lesson`, 'PUT', lessonSave(0, sampleLesson(lessonImage(image)))), 409)).toEqual({ error: 'lesson_media_unknown', media: [image] })
    expect((await org.audited()).filter(entry => entry.action === 'lecture.media_uploaded')).toHaveLength(2)
  })

  it('save a lesson of sixty pages page by page, and read it back a part at a time', async () => {
    const { author, lecture, revision: first, publishAll } = await lectureFixture()
    const lesson = manyPages(60)
    let revision = first
    for (const [index, page] of lesson.pages.entries()) {
      revision = (await json(await author(`/lectures/${lecture}/lesson`, 'PUT', { revision, lang: lesson.lang, order: lesson.pages.slice(0, index + 1).map(item => item.id), pages: [page] }))).revision
    }
    const read = await json(await author(`/lectures/${lecture}`))
    expect(read.lesson).toMatchObject({ revision, pages: lesson.pages.slice(0, pageLimits.lessonPages), nextCursor: expect.any(String) })
    expect(read.lecture.pages).toBe(60)
    await expectStatus(author(`/lectures/${lecture}/lesson`), 400)
    expect((await draftLecture(author, lecture)).lesson).toEqual(lesson)
    await publishAll(revision)
    // A save that keeps every page but the last two leaves the rest as they were; the publication keeps its sixty.
    const kept = lesson.pages.slice(0, 58)
    expect((await json(await author(`/lectures/${lecture}/lesson`, 'PUT', { revision, lang: 'en', order: kept.map(page => page.id), pages: [] }))).revision).toBe(revision + 1)
    expect((await draftLecture(author, lecture)).lesson!.pages).toEqual(kept)
    expect(await count("SELECT COUNT(*) AS count FROM lecture_pages WHERE lecture_id = ? AND copy = 'publication'", lecture)).toBe(60)
    // A page read past a change names the revision it was read at, so the editor reads the draft again from the start.
    expect((await json(await author(`/lectures/${lecture}/lesson?cursor=${read.lesson.nextCursor}`))).revision).toBe(revision + 1)
  })

  it('refuse a save that orders a page it lacks, repeats an id across pages, or outgrows its body', async () => {
    const { author, lecture, revision } = await lectureFixture()
    const save = (order: string[], pages: LessonPage[], at = revision) => author(`/lectures/${lecture}/lesson`, 'PUT', { revision: at, lang: 'en', order, pages })
    const [first, second] = manyPages(2).pages as [LessonPage, LessonPage]
    expect(await json(await save(['p1', 'absent'], []), 409)).toEqual({ error: 'lesson_page_unknown', pages: ['absent'] })
    // A new page reusing an id of a page that is kept clashes with it; replacing that page frees its ids.
    const clash = { ...second, objects: [{ ...second.objects[0]!, id: 'title' }], steps: [{ ...second.steps[0]!, ops: [{ op: 'add' as const, id: 'title' }] }] }
    expect(await json(await save(['p1', clash.id], [clash]), 409)).toEqual({ error: 'lesson_id_taken', ids: ['title'] })
    await expectStatus(save([first.id, clash.id], [first, clash]), 200)
    const huge = { ...first, objects: [{ ...first.objects[0]!, kind: 'text', text: 'x'.repeat(boardObjectLimits.textChars) }] } as LessonPage
    expect(await json(await save([first.id], Array.from({ length: 40 }, () => huge), revision + 1), 413)).toEqual({ error: 'lesson_too_large', maxBytes: requestBodyLimits.lesson })
  })

  it('count toward the text quota of a member\'s own learning', async () => {
    const org = await organization()
    const collection = await org.collection()
    await org.open(collection)
    const { id: maker } = await json(await org.call(org.owner, '/roles', 'POST', { name: 'Maker', permissions: ['learning.view', 'learning.create'] }), 201)
    const alice = await org.member('alice', maker)
    const mine = authorOf(org, alice)
    const [learning, module, lecture] = [newId(), newId(), newId()]
    await expectStatus(mine(`/learnings/${learning}`, 'PUT', { title: 'Mine', description: '', references: [], collectionId: collection, owned: true, revision: null }), 200)
    await expectStatus(mine(`/modules/${module}`, 'PUT', { learningId: learning, title: 'Week', description: '', revision: null }), 200)
    await expectStatus(mine(`/lectures/${lecture}`, 'PUT', { learningId: learning, moduleId: module, title: 'L', objectives: '', references: [], practice: null, revision: null }), 200)
    await expectStatus(org.call(org.owner, `/quotas/members/${alice.id}`, 'PUT', { quotas: { ...learnerQuotaDefaults, textBytes: 100 }, expected: null }), 204)
    expect(await json(await mine(`/lectures/${lecture}/lesson`, 'PUT', lessonSave(0, sampleLesson())), 409)).toEqual({ error: 'text_storage_limit', limit: 100, used: 0 })
  })

  it('are an agent\'s too, where its person may write and lets it', async () => {
    const { org, collection, author, learning, lecture, revision, lesson } = await lectureFixture()
    const writer = await org.member('writer')
    await org.give(writer.id, 'author', collection)
    const scope = { db: env.DB, organization: org.id, session: await org.agent(writer) }
    const agent = new AuthoringSources({ env, get: () => scope } as unknown as RequestContext)
    const { lang, version, pages } = lesson
    const save = { header: { lang, version }, order: pages.map(page => page.id), pages }
    expect(await agent.saveLesson(lecture, revision, save)).toBeNull()
    await org.give((await env.DB.prepare('SELECT id FROM agent_connections WHERE member_id = ?').bind(writer.id).first<string>('id'))!, 'agent-author')
    expect(await agent.saveLesson(lecture, revision, save)).toBe(revision + 1)
    expect((await workspaceOf(author, learning)).lectures[0].changed).toMatchObject({ by: { name: 'writer' }, agent: 'Agent' })
    expect((await call(org.path(`/authoring/lectures/${lecture}`), {})).status).toBe(401)
  })
})

/** A lesson of `count` pages, each with its own heading and one narrated step, ids unique across the lesson. */
function manyPages(length: number): LessonDocument {
  return {
    version: 1, lang: 'en',
    pages: Array.from({ length }, (_, index) => ({
      id: `page-${index}`, regions: [{ id: `notes-${index}`, kind: 'flow' as const, box: { x: 0, y: 0, width: 100, height: 100 } }],
      objects: [{ id: `heading-${index}`, region: `notes-${index}`, kind: 'heading' as const, text: `Part ${index + 1}` }],
      steps: [{ id: `step-${index}`, say: `Part ${index + 1} begins here.`, ops: [{ op: 'add' as const, id: `heading-${index}` }] }],
    })),
  }
}
