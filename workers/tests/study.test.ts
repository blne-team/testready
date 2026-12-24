import {
  lectureFeedbackLimits, learnerLesson, lessonAnswerLimits, newId, type ItemResponse, type LearnerHome, type LearningOverview, type LectureRead, type LessonDocument,
} from '@testready/shared'
import { describe, expect, it } from 'vitest'
import { expectStatus, json } from './helpers/api'
import { authorOf, citedMaterial, lectureFixture, offerMedia, type LectureFixture } from './helpers/authoring'
import { count, sql } from './helpers/fixtures'
import { firstPage, lessonSave, sampleLesson } from './helpers/lessons'
import { organization, type TestMember } from './helpers/organizations'

const right: ItemResponse = { kind: 'choice', selected: ['a'] }
const wrong: ItemResponse = { kind: 'choice', selected: ['b'] }

/** Someone studying the fixture's learning, and what they do in it. */
function studying({ org, learning, lecture }: LectureFixture, who: TestMember) {
  const path = (id = lecture) => `/learnings/${learning}/lectures/${id}`
  return {
    home: async (): Promise<LearnerHome> => json(await org.call(who, '/home')),
    overview: async (): Promise<LearningOverview> => (await json(await org.call(who, `/learnings/${learning}`))).learning,
    read: (id?: string) => org.call(who, path(id)),
    lecture: async (id?: string): Promise<LectureRead> => json(await org.call(who, path(id))),
    place: (step: number, revision = 1, id?: string) => org.call(who, `${path(id)}/progress`, 'PUT', { revision, step }),
    answer: (response: ItemResponse, questionId = 'check', revision = 1, id?: string) => org.call(who, `${path(id)}/answers`, 'POST', { revision, questionId, response }),
    feedback: (body: object = {}, id = newId()) => org.call(who, `${path()}/feedback`, 'POST', { id, kind: 'error', message: 'The ratio is upside down.', revision: 1, page: 1, step: 2, ...body }),
  }
}

describe('studying', () => {
  it('starts, goes on where the learner stopped, and moves to the next lecture', async () => {
    const fixture = await lectureFixture()
    const { org, author, learning, lecture, addLecture, publish, publishAll } = fixture
    const [alice, stranger] = [await org.member('alice', 'learner'), await org.member('stranger')]
    const { home, overview, place, answer } = studying(fixture, alice)
    expect(await home()).toEqual({ resume: null, waiting: { exam: null, exams: [], mistakes: [] }, learnings: { items: [], nextCursor: null }, makes: false })
    await publishAll()
    const second = await addLecture('The next one')
    await expectStatus(author(`/lectures/${second}/lesson`, 'PUT', lessonSave(0, sampleLesson())), 200)
    await expectStatus(publish(['lecture', second, 1]), 200)

    const listed = { id: learning, title: 'Foundations', collectionTitle: 'Physics', owned: false }
    // Before they begin, Home already names where: the first lecture of their first learning.
    expect(await home()).toMatchObject({ resume: { lecture: { id: lecture }, step: 0, steps: 3 }, learnings: { items: [{ ...listed, lectures: 2, completed: 0 }] } })
    expect(await studying(fixture, stranger).home()).toMatchObject({ learnings: { items: [] } })
    await expectStatus(place(2), 204)
    expect((await home()).resume).toEqual({ learning: { id: learning, title: 'Foundations' }, lecture: { id: lecture, title: 'Study and practise' }, step: 2, steps: 3 })
    expect((await overview()).lectures).toMatchObject([{ id: lecture, started: true, completed: false }, { id: second, started: false }])
    // The last step asks a question: the place moves past it once it is answered, and that finishes the lecture.
    expect((await place(4)).status).toBe(400)
    await expectStatus(answer(right), 200)
    await expectStatus(place(3), 204)
    expect(await home()).toMatchObject({ resume: { lecture: { id: second }, step: 0 }, learnings: { items: [{ lectures: 2, completed: 1 }] } })
    // Going back into a finished lecture leaves it finished.
    await expectStatus(place(1), 204)
    expect((await overview()).lectures[0]).toMatchObject({ completed: true, started: true })
    await expectStatus(answer(right, 'check', 1, second), 200)
    await expectStatus(place(3, 1, second), 204)
    expect((await home()).resume).toBeNull()
  })

  it('reaches a learning only while its collection is open, and what is published in it', async () => {
    const fixture = await lectureFixture()
    const { org, collection, author, learning, module, lecture, publish } = fixture
    const alice = await org.member('alice', 'learner')
    const { read, overview } = studying(fixture, alice)
    const status = async () => [(await org.call(alice, `/learnings/${learning}`)).status, (await read()).status]
    expect(await status()).toEqual([404, 404])
    await expectStatus(publish(['learning', learning, 0]), 200)
    expect(await overview()).toMatchObject({ title: 'Foundations', modules: [], lectures: [], paid: null, can: { edit: false, keepWork: true, ask: false } })
    await expectStatus(publish(['lecture', lecture, 1]), 200)
    expect(await status()).toEqual([200, 404])
    await expectStatus(publish(['module', module, 0]), 200)
    expect(await status()).toEqual([200, 200])
    // A lecture is reached through its own learning alone.
    const other = await lectureFixture({}, org, collection)
    await other.publishAll()
    expect((await org.call(alice, `/learnings/${other.learning}/lectures/${lecture}`)).status).toBe(404)
    await expectStatus(author(`/modules/${module}/publication`, 'DELETE'), 200)
    expect(await status()).toEqual([200, 404])
    await expectStatus(publish(['module', module, 0]), 200)
    await org.open(collection, false)
    expect(await status()).toEqual([404, 404])
    expect((await org.call(org.owner, `/learnings/${learning}`)).status).toBe(404)
  })

  it('opens one module to someone let into it alone, naming the rest to those who may know of it', async () => {
    const fixture = await lectureFixture()
    const { org, collection, author, learning, module, lecture, lectureDetails, publish, publishAll } = fixture
    await publishAll()
    const [paid, closed, coming] = [newId(), newId(), newId()]
    await expectStatus(author(`/modules/${paid}`, 'PUT', { learningId: learning, title: 'The rest', description: '', revision: null }), 200)
    await expectStatus(author(`/lectures/${closed}`, 'PUT', { ...lectureDetails, title: 'Closed', moduleId: paid, revision: null }), 200)
    await expectStatus(author(`/lectures/${closed}/lesson`, 'PUT', lessonSave(0, sampleLesson())), 200)
    await expectStatus(author(`/lectures/${coming}`, 'PUT', { ...lectureDetails, title: 'Coming', announced: true, moduleId: module, revision: null }), 200)
    await expectStatus(publish(['module', paid, 0], ['lecture', closed, 1]), 200)
    await expectStatus(org.call(org.owner, `/collections/${collection}/paid-note`, 'PUT', { paidNote: 'Ask us.', revision: 0 }), 200)
    const visitor = await org.member('visitor')
    await org.give(visitor.id, 'preview-reader', module)
    const { overview, read, home, place } = studying(fixture, visitor)
    expect(await overview()).toMatchObject({ modules: [{ id: module }], lectures: [{ id: lecture }], paid: null, upcoming: [{ id: coming, title: 'Coming' }], can: { keepWork: false } })
    await org.give(visitor.id, 'preview-visitor', collection)
    expect((await overview()).paid).toMatchObject({ note: 'Ask us.', modules: [{ id: paid, title: 'The rest' }], lectures: [{ id: closed, title: 'Closed' }] })
    expect([(await read()).status, (await read(closed)).status, (await read(coming)).status]).toEqual([200, 404, 404])
    expect((await home()).learnings.items).toMatchObject([{ id: learning, lectures: 1, completed: 0 }])
    expect((await place(1, 1, closed)).status).toBe(404)
  })

  it('shows a lecture without its keys, with the learner\'s answers, narration and board', async () => {
    const org = await organization()
    await offerMedia(org)
    const collection = await org.collection('Physics')
    await org.open(collection)
    const references = await citedMaterial(org, collection, 'Winding text.')
    const fixture = await lectureFixture({ references }, org, collection)
    await fixture.publishAll()
    const alice = await org.member('alice', 'learner')
    const { lecture, overview, answer } = studying(fixture, alice)
    const read = await lecture()
    expect(read).toMatchObject({ lecture: { title: 'Study and practise', objectives: 'Explain the method.', practice: null, revision: 1 }, board: null, step: null, lesson: { revision: 1, answers: {}, nextCursor: null } })
    expect(read.lesson.pages).toEqual(learnerLesson(fixture.lesson).pages)
    expect(JSON.stringify(read)).not.toContain('The supply side is the primary.')
    expect(Object.keys(read.lesson.narration!)).toEqual(['s1', 's2'])
    expect((await overview()).sections).toMatchObject([{ id: references[0]!.sectionId, title: 'Reference', locator: 'Page 1' }])

    // Each answer is graded and kept, and the same one again answers as it did.
    for (let times = 0; times < 2; times++) expect((await json(await answer(wrong))).answer.correct).toBe(false)
    expect((await json(await answer(right))).answer).toMatchObject({ correct: true })
    expect(Object.keys((await lecture()).lesson.answers)).toEqual(['check'])
    expect(await count('SELECT COUNT(*) AS count FROM attempt_answers WHERE member_id = ?', alice.id)).toBe(2)
    expect((await answer(right, 'missing')).status).toBe(400)
    expect((await answer({ kind: 'choice', selected: ['z'] })).status).toBe(400)
    const board = newId()
    await sql(`INSERT INTO resources (organization_id, id, kind, parent_id) VALUES (?, ?, 'board', ?)`, org.id, board, alice.id)
    await sql('INSERT INTO boards (organization_id, id, member_id, learning_id, lecture_id, updated_at) VALUES (?, ?, ?, ?, ?, 0)', org.id, board, alice.id, fixture.learning, fixture.lecture)
    expect((await lecture()).board).toBe(board)
    // Another learner has their own place, answers and board.
    expect(await studying(fixture, await org.member('bob', 'learner')).lecture()).toMatchObject({ board: null, step: null, lesson: { answers: {} } })
  })

  it('starts over when the lecture is published anew', async () => {
    const fixture = await lectureFixture()
    const { org, author, lecture, publish, publishAll } = fixture
    await publishAll()
    const learner = studying(fixture, await org.member('alice', 'learner'))
    await expectStatus(learner.answer(right), 200)
    await expectStatus(learner.place(3), 204)
    const changed = sampleLesson()
    firstPage(changed).steps[0]!.say = 'Look again.'
    await expectStatus(author(`/lectures/${lecture}/lesson`, 'PUT', lessonSave(1, changed)), 200)
    await expectStatus(publish(['lecture', lecture, 2]), 200)
    expect(await json(await learner.place(1), 409)).toEqual({ error: 'lecture_changed' })
    expect(await json(await learner.answer(right), 409)).toEqual({ error: 'lecture_changed' })
    expect(await learner.lecture()).toMatchObject({ step: null, lesson: { revision: 2, answers: {} } })
    expect((await learner.overview()).lectures[0]).toMatchObject({ completed: false, started: false })
  })

  it('takes so many different answers to one question', async () => {
    const fixture = await lectureFixture()
    const { org, author, lecture, publish, module, learning } = fixture
    const asking: LessonDocument = sampleLesson()
    const letters = ['a', 'b', 'c', 'd', 'e', 'f']
    const question = firstPage(asking).objects.find(object => object.id === 'check') as Extract<LessonDocument['pages'][number]['objects'][number], { kind: 'question' }>
    question.item = { prompt: 'Which?', interaction: { kind: 'choice', multiple: true, options: letters.map(id => ({ id, text: id, correct: id < 'c' })) } }
    await expectStatus(author(`/lectures/${lecture}/lesson`, 'PUT', lessonSave(1, asking)), 200)
    await expectStatus(publish(['learning', learning, 0], ['module', module, 0], ['lecture', lecture, 2]), 200)
    const { answer } = studying(fixture, await org.member('alice', 'learner'))
    const picks = Array.from({ length: 2 ** letters.length - 1 }, (_, index) => letters.filter((_letter, bit) => (index + 1) & (1 << bit))).filter(pick => pick.join() !== 'a,b')
    for (const selected of picks.slice(0, lessonAnswerLimits.perQuestion)) await expectStatus(answer({ kind: 'choice', selected }, 'check', 2), 200)
    expect(await json(await answer({ kind: 'choice', selected: picks[lessonAnswerLimits.perQuestion]! }, 'check', 2), 409)).toEqual({ error: 'answer_limit' })
    await expectStatus(answer({ kind: 'choice', selected: picks[0]! }, 'check', 2), 200)
  })

  it('includes a learning of one\'s own, while its collection is open to them', async () => {
    const org = await organization()
    const collection = await org.collection('Physics')
    await org.open(collection)
    const { id: maker } = await json(await org.call(org.owner, '/roles', 'POST', { name: 'Maker', permissions: ['learning.view', 'learning.create'] }), 201)
    const alice = await org.member('alice', maker)
    const mine = authorOf(org, alice)
    const [learning, module, lecture] = [newId(), newId(), newId()]
    expect(await json(await org.call(alice, '/learning-places'))).toEqual({ items: [{ id: collection, title: 'Physics' }], nextCursor: null })
    await expectStatus(mine(`/learnings/${learning}`, 'PUT', { title: 'Mine', description: '', references: [], collectionId: collection, owned: true, revision: null }), 200)
    await expectStatus(mine(`/modules/${module}`, 'PUT', { learningId: learning, title: 'Week', description: '', revision: null }), 200)
    await expectStatus(mine(`/lectures/${lecture}`, 'PUT', { learningId: learning, moduleId: module, title: 'Ratios', objectives: '', references: [], practice: null, revision: null }), 200)
    await expectStatus(mine(`/lectures/${lecture}/lesson`, 'PUT', lessonSave(0, sampleLesson())), 200)
    const { home, overview, answer, place } = studying({ org, learning, lecture } as LectureFixture, alice)
    expect(await home()).toMatchObject({ makes: true, learnings: { items: [{ id: learning, owned: true, lectures: 1 }] } })
    expect(await overview()).toMatchObject({ owned: true, can: { edit: true }, lectures: [{ id: lecture }] })
    await expectStatus(answer(right), 200)
    await expectStatus(place(3), 204)
    expect((await org.call(org.owner, `/learnings/${learning}`)).status).toBe(404)
    await org.open(collection, false)
    expect(await home()).toEqual({ resume: null, waiting: { exam: null, exams: [], mistakes: [] }, learnings: { items: [], nextCursor: null }, makes: false })
  })
})

describe('feedback on lectures', () => {
  it('is kept once, for staff who read reports, without who sent it', async () => {
    const fixture = await lectureFixture()
    const { org, learning, lecture, publishAll } = fixture
    const [alice, stranger] = [await org.member('alice', 'learner'), await org.member('stranger')]
    const { feedback } = studying(fixture, alice)
    expect((await feedback()).status).toBe(404)
    await publishAll()
    const id = newId()
    for (let times = 0; times < 2; times++) await expectStatus(feedback({}, id), 204)
    expect((await feedback({ step: 9 })).status).toBe(400)
    expect(await json(await feedback({ revision: 0 }), 409)).toEqual({ error: 'lecture_changed' })
    expect((await studying(fixture, stranger).feedback()).status).toBe(404)
    expect(await json(await org.call(org.owner, '/lecture-feedback'))).toEqual({ nextCursor: null, items: [{
      id, kind: 'error', message: 'The ratio is upside down.', revision: 1, page: 1, step: 2, createdAt: expect.any(Number),
      learning: { id: learning, title: 'Foundations' }, lecture: { id: lecture, title: 'Study and practise' },
    }] })
    expect((await org.call(alice, '/lecture-feedback')).status).toBe(403)
    for (let sent = 1; sent < lectureFeedbackLimits.perDay; sent++) await expectStatus(feedback(), 204)
    expect(await json(await feedback(), 429)).toEqual({ error: 'feedback_limit' })
    await expectStatus(feedback({}, id), 204)
  })
})
