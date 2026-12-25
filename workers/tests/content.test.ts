import { env } from 'cloudflare:workers'
import {
  itemLimits, newId, optionLetters, pageLimits, practiceSetLimits, practiceSetRequests, type ManagedCollection, type PracticeSetPage, type PracticeSetRequest, type PracticeSetSummary, type Question,
} from '@testready/shared'
import { describe, expect, it } from 'vitest'
import { expectStatus, json, jsonBytes } from './helpers/api'
import { count, practiceSetSave, question, sql } from './helpers/fixtures'
import { organization, type TestMember, type TestOrganization } from './helpers/organizations'

const collections = async (org: TestOrganization, who: TestMember): Promise<ManagedCollection[]> => (await json(await org.call(who, '/collections'))).items
const savedSet = async (response: Response | Promise<Response>, status = 200): Promise<PracticeSetSummary> => (await json(await response, status)).practiceSet
/** Saves `changes` in the requests the editor and importer send, each at the revision the one before answered. */
async function saveInBatches(org: TestOrganization, who: TestMember, set: string, { collectionId, title, examOnly = false, ...changes }: Omit<PracticeSetRequest, 'examOnly'> & { examOnly?: boolean }) {
  const requests = practiceSetRequests({ collectionId, title, examOnly }, changes)
  let saved: PracticeSetSummary | undefined
  for (const request of requests) {
    const body = { ...request, revision: saved?.revision ?? null }
    expect(jsonBytes(body)).toBeLessThanOrEqual(practiceSetLimits.batchBytes)
    saved = await savedSet(org.call(who, `/practice-sets/${set}`, 'PUT', body))
  }
  return { saved: saved!, requests: requests.length }
}
/** Every question of a draft, read a page at a time. */
async function draftQuestions(org: TestOrganization, set: string) {
  const [questions, positions]: [Question[], number[]] = [[], []]
  let [cursor, pages]: [string | null, number] = [null, 0]
  do {
    const page: PracticeSetPage = await json(await org.call(org.owner, `/practice-sets/${set}${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ''}`))
    expect(page.items.length).toBeLessThanOrEqual(pageLimits.practiceSetQuestions)
    for (const { position, ...entry } of page.items) {
      questions.push(entry)
      positions.push(position)
    }
    ;[cursor, pages] = [page.nextCursor, pages + 1]
  } while (cursor)
  return { questions, positions, pages }
}
const positioned = (questions: Question[]) => questions.map((entry, position) => ({ ...entry, position }))
/** A practice set of `questions`, published in `collection`. */
async function publishedSet(org: TestOrganization, collection: string, questions = [question()], options: { title?: string; examOnly?: boolean } = {}) {
  const id = newId()
  const { revision } = await savedSet(org.call(org.owner, `/practice-sets/${id}`, 'PUT', practiceSetSave({ collectionId: collection, title: 'Set', questions, revision: null, ...options })))
  await expectStatus(org.call(org.owner, `/practice-sets/${id}/publication`, 'PUT', { revision }), 200)
  return id
}

describe('deleting', () => {
  it('takes away what learners never used, and says when something is still needed', async () => {
    const org = await organization()
    const course = await org.collection('Course')
    await org.open(course)
    const gone = (path: string, who = org.owner) => org.call(who, path, 'DELETE')
    const inUse = async (path: string) => expect(await json(await gone(path), 409)).toEqual({ error: 'content_in_use' })
    const [draft, exam, unused] = [newId(), newId(), newId()]
    await savedSet(org.call(org.owner, `/practice-sets/${draft}`, 'PUT', practiceSetSave({ collectionId: course, title: 'Draft', questions: [question()], revision: null })))
    const set = await publishedSet(org, course)
    const terms = (setId: string) => ({ collectionId: course, title: 'Final', minutes: 5, passPercent: 50, sections: [{ setId, count: 1 }], revision: null })
    await json(await org.call(org.owner, `/exams/${unused}`, 'PUT', terms(draft)))
    await json(await org.call(org.owner, `/exams/${exam}`, 'PUT', terms(set)))
    await json(await org.call(org.owner, `/exams/${exam}/publication`, 'PUT', { revision: 0 }))
    const learner = await org.member('alice', 'learner')
    expect((await gone(`/exams/${unused}`, learner)).status).toBe(403)
    // A set an exam asks for, one that was published, a published exam and a course with something in it stay.
    for (const path of [`/practice-sets/${draft}`, `/practice-sets/${set}`, `/exams/${exam}`, `/collections/${course}`]) await inUse(path)
    await json(await org.call(learner, `/practice/attempts/${newId()}`, 'PUT', { kind: 'exam', examId: exam, revision: 0 }))
    await json(await org.call(org.owner, `/exams/${exam}/publication`, 'DELETE'))
    await inUse(`/exams/${exam}`)
    for (const path of [`/exams/${unused}`, `/practice-sets/${draft}`]) await expectStatus(gone(path), 204)
    const { collection: empty } = await json(await org.call(org.owner, '/collections', 'POST', { title: 'Empty' }), 201)
    await expectStatus(gone(`/collections/${empty.id}`), 204)
    expect((await gone(`/collections/${empty.id}`)).status).toBe(404)
    expect((await org.audited()).filter(entry => entry.action.endsWith('.deleted')).map(entry => [entry.action, JSON.parse(entry.detail!).title])).toEqual([['exam.deleted', 'Final'], ['practice_set.deleted', 'Draft'], ['collection.deleted', 'Empty']])
  })
})

describe('collections', () => {
  it('are made and named by who may, opened and closed again', async () => {
    const org = await organization()
    const { collection } = await json(await org.call(org.owner, '/collections', 'POST', { title: 'Physics' }), 201)
    expect(collection).toMatchObject({ title: 'Physics', state: 'draft', reviews: 0, learners: 1, counts: { learnings: 0, practiceSets: 0, exams: 0, materials: 0 }, changed: { by: { id: org.owner.id }, agent: null }, accessNote: '', revision: 0, can: expect.arrayContaining(['content.publish', 'content.audience.write']) })
    const about = { summary: 'Things that move.', subjectId: null }
    const change = (method: string, body: object | undefined, path = '') => org.call(org.owner, `/collections/${collection.id}${path}`, method, body)
    const open = (method: string) => change(method, method === 'PUT' ? {} : undefined, '/publication')
    // Opening and closing change what learners see, not what staff are editing, and doing it again changes nothing.
    for (let times = 0; times < 2; times++) expect((await json(await open('PUT'))).collection).toMatchObject({ state: 'published', revision: 0 })
    expect((await json(await change('PUT', { ...about, title: 'Mechanics', revision: 0 }))).collection.title).toBe('Mechanics')
    expect(await json(await change('PUT', { ...about, title: 'Late', revision: 0 }), 409)).toMatchObject({ error: 'management_conflict', current: { title: 'Mechanics', revision: 1 } })
    expect((await json(await change('PUT', { accessNote: 'Ask us.', revision: 1 }, '/access-note'))).collection.accessNote).toBe('Ask us.')
    for (let times = 0; times < 2; times++) expect((await json(await open('DELETE'))).collection.state).toBe('archived')
    expect((await org.audited()).map(entry => entry.action).filter(action => action.startsWith('collection'))).toEqual(
      ['collection.created', 'collection.published', 'collection.changed', 'collection.access_note_changed', 'collection.archived'])
  })

  it('are listed to staff with a role there, each saying what they may do', async () => {
    const org = await organization()
    const [algebra, physics] = [await org.collection('algebra'), await org.collection('Physics')]
    await org.collection('Botany')
    const author = await org.member('author')
    await org.give(author.id, 'author', physics)
    await org.give(author.id, 'publisher', algebra)
    expect((await collections(org, author)).map(collection => [collection.title, collection.can])).toEqual([
      ['algebra', ['content.read', 'content.publish']], ['Physics', ['content.read', 'content.write']]])
    expect((await json(await org.call(author, '/collections?can=content.write'))).items.map((collection: ManagedCollection) => collection.id)).toEqual([physics])
    expect((await org.call(author, '/collections?can=content.publish')).status).toBe(400)
    // Someone who decides only who learns there finds the collection, and reads nothing in it.
    const { id: role } = await json(await org.call(org.owner, '/roles', 'POST', { name: 'Enrolment', permissions: ['content.audience.write'] }), 201)
    const enrolment = await org.member('enrolment')
    await org.give(enrolment.id, role, algebra)
    expect((await collections(org, enrolment)).map(collection => [collection.title, collection.can])).toEqual([['algebra', ['content.audience.write']]])
    await expectStatus(org.call(enrolment, `/collections/${algebra}`), 200)
    expect((await org.call(enrolment, `/collections/${algebra}/practice-sets`)).status).toBe(403)
    expect((await collections(org, org.owner)).map(collection => collection.title)).toEqual(['algebra', 'Botany', 'Physics'])
    // A learner's role at a collection is no staff role.
    expect(await collections(org, await org.member('learner', 'learner'))).toEqual([])
    expect((await org.call(author, '/collections', 'POST', { title: 'Mine' })).status).toBe(404)
    expect((await org.call(author, `/collections/${algebra}`, 'PUT', { title: 'Mine', revision: 0 })).status).toBe(403)
    expect((await org.call(author, `/collections/${physics}/access-note`, 'PUT', { accessNote: 'Mine', revision: 0 })).status).toBe(403)
  })
})

describe('practice sets', () => {
  it('save 2,000 questions in batches, read back a page at a time and publish whole', async () => {
    const org = await organization()
    const [collection, set] = [await org.collection(), newId()]
    const questions = Array.from({ length: 2000 }, (_, index) => question(`Question ${index + 1}: ${'Which reading is right? '.repeat(8)}`))
    const { saved, requests } = await saveInBatches(org, org.owner, set, { collectionId: collection, title: 'Two thousand', questions: positioned(questions), moved: [], removed: [] })
    expect(requests).toBeGreaterThan(1)
    expect(saved).toMatchObject({ id: set, collectionId: collection, title: 'Two thousand', examOnly: false, revision: requests - 1, questionCount: 2000, publishedRevision: null, state: 'draft' })
    const read = await draftQuestions(org, set)
    expect(read.pages).toBe(2000 / pageLimits.practiceSetQuestions)
    expect(read.questions.map(entry => entry.id)).toEqual(questions.map(entry => entry.id))
    expect(await savedSet(org.call(org.owner, `/practice-sets/${set}/publication`, 'PUT', { revision: saved.revision }))).toMatchObject({ publishedRevision: saved.revision })
    expect(await env.DB.prepare('SELECT COUNT(*) AS count, MIN(position) AS first, MAX(position) AS last FROM catalog_questions WHERE practice_set_id = ? AND version = 1').bind(set).first()).toEqual({ count: 2000, first: 0, last: 1999 })
    // A released question is what learners see, and its key is kept apart.
    const row = await env.DB.prepare('SELECT item FROM catalog_questions WHERE practice_set_id = ? AND position = 1999').bind(set).first<{ item: string }>()
    expect(row!.item).not.toContain('correct')
    expect(await count('SELECT COUNT(*) AS count FROM catalog_answer_keys WHERE practice_set_id = ?', set)).toBe(2000)
  })

  it('move, remove, change and add questions request by request, and release each publication as a new version', async () => {
    const org = await organization()
    const [collection, set] = [await org.collection(), newId()]
    const [a, b, c, d] = ['A', 'B', 'C', 'D'].map(prompt => question(prompt)) as [Question, Question, Question, Question]
    const put = (body: object) => org.call(org.owner, `/practice-sets/${set}`, 'PUT', { collectionId: collection, title: 'Order', examOnly: false, questions: [], moved: [], removed: [], ...body })
    const publish = (revision: number) => org.call(org.owner, `/practice-sets/${set}/publication`, 'PUT', { revision })
    await expectStatus(put({ questions: positioned([a, b, c]), revision: null }), 200)
    await expectStatus(publish(0), 200)
    // Published already: the same answer, and no second release.
    expect(await savedSet(publish(0))).toMatchObject({ state: 'published' })
    const changed = { ...a, item: { ...a.item, prompt: 'A, revised' } }
    expect(await savedSet(put({ revision: 0, questions: [{ ...d, position: 1 }, { ...changed, position: 2 }], moved: [{ id: c.id, position: 0 }], removed: [b.id] }))).toMatchObject({ revision: 1, questionCount: 3, publishedRevision: 0, state: 'changed' })
    expect((await draftQuestions(org, set)).questions).toEqual([c, d, changed])
    expect(await json(await put({ revision: 0, removed: [c.id] }), 409)).toMatchObject({ error: 'management_conflict', current: { revision: expect.any(Number) } })
    expect((await put({ revision: null, questions: positioned([a]) })).status).toBe(409)
    expect((await put({ revision: 1, moved: [{ id: c.id, position: 3 }], removed: [c.id] })).status).toBe(400)
    await expectStatus(publish(1), 200)
    expect((await env.DB.prepare('SELECT version, (SELECT COUNT(*) FROM catalog_questions q WHERE q.practice_set_id = r.practice_set_id AND q.version = r.version) AS questions FROM catalog_releases r WHERE practice_set_id = ? ORDER BY version').bind(set).all()).results)
      .toEqual([{ version: 1, questions: 3 }, { version: 2, questions: 3 }])
    // A change that names no place leaves the question in its own, and a new question goes last, past the gap another left.
    const [e, again] = [question('E'), { ...changed, item: { ...a.item, prompt: 'A, once more' } }]
    await expectStatus(put({ revision: 1, removed: [d.id], questions: [e, again] }), 200)
    expect(await draftQuestions(org, set)).toMatchObject({ questions: [c, again, e], positions: [0, 2, 3] })
    await expectStatus(put({ revision: 2, removed: [a.id, c.id, e.id] }), 200)
    // Nothing to ask, nothing to publish.
    expect(await json(await publish(3), 409)).toEqual({ error: 'not_ready', problems: [{ code: 'no_questions', item: { kind: 'set', id: set, title: 'Order' } }] })
  })

  it('take a question at its limits, and name the request size past one batch', async () => {
    const org = await organization()
    const [collection, set] = [await org.collection(), newId()]
    const options = optionLetters.map((letter, index) => ({ id: letter.toLowerCase(), text: `Option ${letter}`, correct: index === 25, feedback: 'f'.repeat(itemLimits.feedbackChars) }))
    const wide: Question = { id: newId(), item: { prompt: 'p'.repeat(itemLimits.promptChars), explanation: 'e'.repeat(itemLimits.explanationChars), hint: 'h'.repeat(itemLimits.hintChars), interaction: { kind: 'choice', multiple: false, options } } }
    const written: Question = { id: newId(), item: { prompt: 'Explain.', interaction: { kind: 'extendedText', reference: 'r'.repeat(itemLimits.referenceChars) } } }
    await expectStatus(org.call(org.owner, `/practice-sets/${set}`, 'PUT', practiceSetSave({ collectionId: collection, title: 'Wide', questions: [wide, written], revision: null })), 200)
    expect((await draftQuestions(org, set)).questions).toEqual([wide, written])
    const tooLong = { ...wide, id: newId(), item: { ...wide.item, prompt: 'p'.repeat(itemLimits.promptChars + 1) } }
    expect((await org.call(org.owner, `/practice-sets/${set}`, 'PUT', practiceSetSave({ collectionId: collection, title: 'Wide', questions: [tooLong], revision: 0 }))).status).toBe(400)
    const oversized = practiceSetSave({ collectionId: collection, title: 'Wide', revision: 0, questions: Array.from({ length: 8 }, () => ({ ...wide, id: newId() })) })
    expect(await json(await org.call(org.owner, `/practice-sets/${set}`, 'PUT', oversized), 413)).toEqual({ error: 'practice_set_batch_too_large', maxBytes: practiceSetLimits.batchBytes })
    // Large questions come back a few to a page, so a page stays within its bytes.
    const [largeSet, large] = [newId(), Array.from({ length: 12 }, () => ({ ...wide, id: newId() }))]
    await saveInBatches(org, org.owner, largeSet, { collectionId: collection, title: 'Large', questions: positioned(large), moved: [], removed: [] })
    expect((await draftQuestions(org, largeSet)).pages).toBeGreaterThan(1)
  })

  it('are written where one may write and published where one may publish', async () => {
    const [org, other] = [await organization(), await organization()]
    const [physics, maths] = [await org.collection(), await org.collection()]
    const [author, publisher] = [await org.member('author'), await org.member('publisher')]
    await org.give(author.id, 'author', physics)
    await org.give(publisher.id, 'publisher', physics)
    const set = newId()
    const body = (collectionId: string, revision: number | null = null) => practiceSetSave({ collectionId, title: 'Set', questions: [question()], revision })
    expect((await org.call(author, `/practice-sets/${set}`, 'PUT', body(maths))).status).toBe(404)
    expect((await org.call(publisher, `/practice-sets/${set}`, 'PUT', body(physics))).status).toBe(403)
    await expectStatus(org.call(author, `/practice-sets/${set}`, 'PUT', body(physics)), 200)
    // A set stays in its collection.
    expect((await org.call(org.owner, `/practice-sets/${set}`, 'PUT', body(maths, 0))).status).toBe(409)
    expect((await org.call(author, `/practice-sets/${set}/publication`, 'PUT', { revision: 0 })).status).toBe(403)
    await expectStatus(org.call(publisher, `/practice-sets/${set}/publication`, 'PUT', { revision: 0 }), 200)
    // Another organization finds no such set, and may use the same id for its own.
    expect((await other.call(other.owner, `/practice-sets/${set}`)).status).toBe(404)
    await expectStatus(other.call(other.owner, `/practice-sets/${set}`, 'PUT', body(await other.collection())), 200)
    expect((await savedSet(org.call(org.owner, `/practice-sets/${set}`))).publishedRevision).toBe(0)
  })

  it('are listed a page at a time, by title', async () => {
    const org = await organization()
    const collection = await org.collection()
    const ids = Array.from({ length: pageLimits.practiceSets + 1 }, () => newId())
    await sql(`INSERT INTO resources (organization_id, id, kind, parent_id) SELECT ?1, value, 'set', ?2 FROM json_each(?3)`, org.id, collection, JSON.stringify(ids))
    await sql(`INSERT INTO practice_sets (organization_id, id, collection_id, title) SELECT ?1, value, ?2, printf('Set %02d', key) FROM json_each(?3)`, org.id, collection, JSON.stringify(ids))
    const first = await json(await org.call(org.owner, `/collections/${collection}/practice-sets`))
    expect(first.items.map((set: PracticeSetSummary) => set.id)).toEqual(ids.slice(0, -1))
    expect(await json(await org.call(org.owner, `/collections/${collection}/practice-sets?cursor=${encodeURIComponent(first.nextCursor)}`))).toMatchObject({ items: [{ id: ids.at(-1) }], nextCursor: null })
  })

  it('show only images uploaded to their collection', async () => {
    const org = await organization()
    const [physics, maths] = [await org.collection(), await org.collection()]
    const uploaded = newId()
    await sql(`INSERT INTO stored_files (organization_id, key, kind, bytes, created_at) VALUES (?, ?, 'question_image', 1, 0)`, org.id, uploaded)
    await sql('INSERT INTO question_images (organization_id, id, collection_id) VALUES (?, ?, ?)', org.id, uploaded, physics)
    const save = (collectionId: string, id: string) => org.call(org.owner, `/practice-sets/${newId()}`, 'PUT',
      practiceSetSave({ collectionId, title: 'Images', questions: [{ ...question(), image: { id, description: 'A circuit' } } as Question], revision: null }))
    expect((await save(physics, newId())).status).toBe(409)
    expect((await save(maths, uploaded)).status).toBe(409)
    await expectStatus(save(physics, uploaded), 200)
  })
})

describe('exams', () => {
  it('draw from sets of their collection, and are published once those are released, and withdrawn', async () => {
    const org = await organization()
    const [collection, elsewhere] = [await org.collection(), await org.collection()]
    const set = await publishedSet(org, collection, [question('One'), question('Two')], { title: 'Two questions' })
    const [foreign, unpublished, exam] = [await publishedSet(org, elsewhere), newId(), newId()]
    await expectStatus(org.call(org.owner, `/practice-sets/${unpublished}`, 'PUT', practiceSetSave({ collectionId: collection, title: 'Draft', questions: [question()], revision: null })), 200)
    const save = (body: object = {}) => org.call(org.owner, `/exams/${exam}`, 'PUT', { collectionId: collection, title: 'Final', minutes: 60, passPercent: 70, sections: [{ setId: set, count: 5 }], revision: null, ...body })
    for (const setId of [foreign, newId()]) expect((await save({ sections: [{ setId, count: 1 }] })).status).toBe(409)
    for (const sections of [[], [{ setId: set, count: 0 }], [{ setId: set, count: 1 }, { setId: set, count: 1 }]]) expect((await save({ sections })).status).toBe(400)
    // A section asks no more than its set has.
    expect((await json(await save())).exam).toMatchObject({ id: exam, title: 'Final', questionCount: 2, revision: 0, publishedRevision: null })
    expect((await json(await save({ title: 'Final exam', revision: 0 }))).exam).toMatchObject({ title: 'Final exam', revision: 1 })
    const status = (action: string, revision: number, id = exam) => org.call(org.owner, `/exams/${id}/publication`, action === 'publish' ? 'PUT' : 'DELETE', action === 'publish' ? { revision } : undefined)
    // An exam is prepared before its sets are released, and waits for them to be published.
    const early = newId()
    expect((await json(await org.call(org.owner, `/exams/${early}`, 'PUT', { collectionId: collection, title: 'Early', minutes: 10_080, passPercent: 50, sections: [{ setId: unpublished, count: 1 }], revision: null }))).exam).toMatchObject({ questionCount: 0 })
    expect(await json(await status('publish', 0, early), 409)).toEqual({ error: 'not_ready', problems: [{ code: 'set_not_released', item: { kind: 'set', id: unpublished, title: 'Draft' } }] })
    await expectStatus(org.call(org.owner, `/practice-sets/${unpublished}/publication`, 'PUT', { revision: 0 }), 200)
    expect((await json(await status('publish', 0, early))).exam).toMatchObject({ questionCount: 1, publishedRevision: 0 })
    expect((await status('publish', 0)).status).toBe(409)
    expect((await json(await status('publish', 1))).exam).toMatchObject({ publishedRevision: 1 })
    expect((await json(await status('withdraw', 1))).exam).toMatchObject({ publishedRevision: null })
    const listed = await json(await org.call(org.owner, `/collections/${collection}/exams`))
    expect(listed).toMatchObject({ items: [{ id: early, title: 'Early' }, { id: exam, title: 'Final exam', minutes: 60, questionCount: 2 }], nextCursor: null })
    expect((await org.audited()).map(entry => entry.action).filter(action => action.startsWith('exam'))).toEqual(['exam.created', 'exam.updated', 'exam.created', 'exam.published', 'exam.published', 'exam.withdrawn'])
  })
})
