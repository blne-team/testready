import {
  dayMs, homeLimits, lectureFeedbackLimits, learnerLesson, lessonAnswerLimits, newId, pageLimits, type ItemResponse, type LearnerHome, type LecturePictures, type LearningOverview, type LectureRead, type LessonDocument,
} from '@testready/shared'
import { describe, expect, it } from 'vitest'
import { expectStatus, json } from './helpers/api'
import { authorOf, citedMaterial, lectureFixture, offerMedia, type LectureFixture } from './helpers/authoring'
import { count, sql } from './helpers/fixtures'
import { firstPage, lessonSave, sampleLesson } from './helpers/lessons'
import { organization, type TestMember } from './helpers/organizations'
import { choices, practising, publishExam, publishSet } from './helpers/practice'

/** When the day began, as a learner in UTC has it. */
const today = () => Math.floor(Date.now() / dayMs) * dayMs
const quiet = { lectures: 0, answers: 0, correct: 0 }
const quietWeek = Array.from({ length: homeLimits.days }, () => quiet)
const right: ItemResponse = { kind: 'choice', selected: ['a'] }
const wrong: ItemResponse = { kind: 'choice', selected: ['b'] }

/** Someone studying the fixture's learning, and what they do in it. */
function studying({ org, learning, lecture }: LectureFixture, who: TestMember) {
  const path = (id = lecture) => `/learnings/${learning}/lectures/${id}`
  return {
    home: async (): Promise<LearnerHome> => json(await org.call(who, `/home?today=${today()}`)),
    pictures: async (...lectures: string[]): Promise<LecturePictures> => json(await org.call(who, `/lecture-pictures?of=${lectures.join(',')}`)),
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
    const { org, collection, author, learning, lecture, addLecture, publish, publishAll } = fixture
    const [alice, stranger] = [await org.member('alice', 'learner'), await org.member('stranger')]
    const { home, overview, place, answer } = studying(fixture, alice)
    expect(await home()).toEqual({ resume: null, week: quietWeek, waiting: { exam: null, exams: [], mistakes: [] }, given: [], courses: [], total: 0, subjects: [{ subject: null, courses: 1 }] })
    await publishAll()
    const second = await addLecture('The next one')
    await expectStatus(author(`/lectures/${second}/lesson`, 'PUT', lessonSave(0, sampleLesson())), 200)
    await expectStatus(publish(['lecture', second, 1]), 200)

    // What is open to everyone in the organization is nobody's in particular: it is there to find, until they begin.
    expect(await home()).toMatchObject({ resume: null, given: [], courses: [], subjects: [{ subject: null, courses: 1 }] })
    expect(await studying(fixture, stranger).home()).toMatchObject({ subjects: [] })
    await expectStatus(place(2), 204)
    expect((await home()).resume).toEqual({ learning: { id: learning, title: 'Foundations', course: { id: collection, title: 'Physics' }, alone: true }, lecture: { id: lecture, title: 'Study and practise' }, step: 2, steps: 3,
      picture: { lecture, lesson: learnerLesson(sampleLesson()), position: { step: 2, answers: {} } } })
    expect((await overview()).lectures).toMatchObject([{ id: lecture, started: true, completed: false }, { id: second, started: false }])
    // The last step asks a question: the place moves past it once it is answered, and that finishes the lecture.
    expect((await place(4)).status).toBe(400)
    await expectStatus(answer(right), 200)
    await expectStatus(place(3), 204)
    // They go on there from Home, where the course itself is once they put it.
    expect(await home()).toMatchObject({ resume: { lecture: { id: second }, step: 0 }, courses: [], total: 0 })
    await expectStatus(org.call(alice, `/courses/${collection}/home`, 'PUT', { shown: true }), 200)
    expect(await home()).toMatchObject({ resume: { lecture: { id: second }, step: 0 }, courses: [{ id: collection, counts: { lectures: 2 }, completed: 1, home: true, cover: lecture }], total: 1 })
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
    expect(await overview()).toMatchObject({ title: 'Foundations', modules: [], lectures: [], locked: null, can: { edit: false, keepWork: true, ask: false } })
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
    const [locked, closed, coming] = [newId(), newId(), newId()]
    await expectStatus(author(`/modules/${locked}`, 'PUT', { learningId: learning, title: 'The rest', description: '', revision: null }), 200)
    await expectStatus(author(`/lectures/${closed}`, 'PUT', { ...lectureDetails, title: 'Closed', moduleId: locked, revision: null }), 200)
    await expectStatus(author(`/lectures/${closed}/lesson`, 'PUT', lessonSave(0, sampleLesson())), 200)
    await expectStatus(author(`/lectures/${coming}`, 'PUT', { ...lectureDetails, title: 'Coming', announced: true, moduleId: module, revision: null }), 200)
    await expectStatus(publish(['module', locked, 0], ['lecture', closed, 1]), 200)
    await expectStatus(org.call(org.owner, `/collections/${collection}/access-note`, 'PUT', { accessNote: 'Ask us.', revision: 0 }), 200)
    const visitor = await org.member('visitor')
    await org.letIn(visitor.id, module)
    const { overview, read, place } = studying(fixture, visitor)
    expect(await overview()).toMatchObject({ modules: [{ id: module }], lectures: [{ id: lecture }], locked: null, upcoming: [{ id: coming, title: 'Coming' }], can: { keepWork: false } })
    await org.give(visitor.id, 'preview-visitor', collection)
    expect((await overview()).locked).toMatchObject({ note: 'Ask us.', modules: [{ id: locked, title: 'The rest' }], lectures: [{ id: closed, title: 'Closed' }] })
    expect([(await read()).status, (await read(closed)).status, (await read(coming)).status]).toEqual([200, 404, 404])
    expect((await json(await org.call(visitor, '/courses'))).items).toMatchObject([{ id: collection, opens: 'part', note: 'Ask us.', counts: { lectures: 2 }, completed: 0 }])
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

  it('shows a lecture as its board: the page the learner is on, or the first, and no key', async () => {
    const fixture = await lectureFixture()
    const { org, author, lecture, addLecture, publish, publishAll } = fixture
    const page = firstPage(sampleLesson())
    const renamed = (name: string) => ({
      ...page, id: name, regions: page.regions.map(region => ({ ...region, id: `${name}-${region.id}` })),
      objects: page.objects.map(object => ({ ...object, id: `${name}-${object.id}`, region: `${name}-${object.region}` })),
      steps: page.steps.map(step => ({ ...step, id: `${name}-${step.id}`, ops: step.ops.map(op => ({ ...op, id: `${name}-${op.id}` })), ...step.ask && { ask: `${name}-${step.ask}` } })),
    }) as typeof page
    const lesson: LessonDocument = { ...sampleLesson(), pages: [renamed('one'), renamed('two')] }
    await expectStatus(author(`/lectures/${lecture}/lesson`, 'PUT', { ...lessonSave(1, lesson) }), 200)
    await publishAll(2)
    const more = await Promise.all(Array.from({ length: pageLimits.lecturePictures }, async (_, index) => {
      const id = await addLecture(`Lecture ${String(index).padStart(2, '0')}`)
      await expectStatus(author(`/lectures/${id}/lesson`, 'PUT', lessonSave(0, sampleLesson())), 200)
      await expectStatus(publish(['lecture', id, 1]), 200)
      return id
    }))
    const alice = await org.member('alice', 'learner')
    const { pictures, place, answer } = studying(fixture, alice)
    const all = [lecture, ...more]
    const shown = async () => (await pictures(lecture)).items[0]
    // As many as one answer holds, and which to ask for again.
    const first = await pictures(...all)
    expect([first.items.length, first.rest.length]).toEqual([pageLimits.lecturePictures, 1])
    const rest = await pictures(...first.rest)
    expect([...first.items, ...rest.items].map(picture => picture.lecture).sort()).toEqual(all.sort())
    expect(rest.rest).toEqual([])
    // One not begun shows its first page up to the question it asks, which it does not give away.
    expect(await shown()).toEqual({ lecture, lesson: { ...learnerLesson(lesson), pages: [learnerLesson(lesson).pages[0]] }, position: { step: 3, answers: {} } })
    expect(JSON.stringify(await shown())).not.toContain('The supply side is the primary.')
    await expectStatus(answer(right, 'one-check', 2), 200)
    await expectStatus(place(4, 2), 204)
    expect(await shown()).toMatchObject({ lesson: { pages: [{ id: 'two' }] }, position: { step: 1 } })
    await expectStatus(place(3, 2), 204)
    expect(await shown()).toMatchObject({ lesson: { pages: [{ id: 'one' }] }, position: { step: 3, answers: { 'one-check': { correct: true } } } })
    // A finished one is itself again: its first page, whole.
    await expectStatus(answer(right, 'two-check', 2), 200)
    await expectStatus(place(6, 2), 204)
    expect(await shown()).toMatchObject({ lesson: { pages: [{ id: 'one' }] }, position: { step: 3 } })
    // Whoever the lectures do not open for sees none of them. (Agents: practice.test.ts.)
    expect(await studying(fixture, await org.member('stranger')).pictures(lecture)).toEqual({ items: [], rest: [] })
    expect((await org.call(alice, '/lecture-pictures')).status).toBe(400)
  })

  it('counts the days of the learner\'s week where they are', async () => {
    const fixture = await lectureFixture()
    const { org, collection, publishAll } = fixture
    await publishAll()
    const learner = await org.member('alice', 'learner')
    const { home, place } = studying(fixture, learner)
    const questions = choices(4)
    const set = await publishSet(org, collection, questions, { title: 'Windings' })
    const alice = practising(org, learner)
    let attempt = await alice.start({ kind: 'set', setId: set, mode: 'sequential' })
    for (const [position, letter] of ['A', 'B', 'B', 'B'].entries()) attempt = await alice.answer(await alice.move(attempt, position), letter)
    await expectStatus(place(1), 204)
    const answeredAt = (position: number, at: number) => sql('UPDATE attempt_answers SET answered_at = ? WHERE attempt_id = ? AND position = ?', at, attempt.id, position)
    await answeredAt(0, today() - 1)
    await answeredAt(1, today() - 6 * dayMs)
    await answeredAt(2, today() - 6 * dayMs - 1)
    const { week } = await home()
    expect(week).toEqual([{ ...quiet, answers: 1, correct: 1 }, quiet, quiet, quiet, quiet, { ...quiet, answers: 1 }, { lectures: 1, answers: 1, correct: 1 }])
    // An exam under way keeps its answers to itself.
    const exam = await publishExam(org, collection, [{ setId: set, count: 2 }])
    const running = await alice.answer(await alice.start({ kind: 'exam', examId: exam, revision: 0 }), 'B')
    expect((await home()).week).toEqual(week)
    await alice.finish(running)
    expect((await home()).week.at(-1)).toMatchObject({ answers: 2 })
    expect((await studying(fixture, await org.member('bob', 'learner')).home()).week).toEqual(quietWeek)
    expect((await org.call(learner, '/home')).status).toBe(400)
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
    expect((await json(await org.call(alice, '/learnings'))).items).toMatchObject([{ id: learning, owned: true, lectures: 1 }])
    expect(await overview()).toMatchObject({ owned: true, can: { edit: true }, lectures: [{ id: lecture }] })
    await expectStatus(answer(right), 200)
    await expectStatus(place(3), 204)
    expect((await org.call(org.owner, `/learnings/${learning}`)).status).toBe(404)
    await org.open(collection, false)
    expect(await home()).toEqual({ resume: null, week: [...quietWeek.slice(1), { ...quiet, lectures: 1 }], waiting: { exam: null, exams: [], mistakes: [] }, given: [], courses: [], total: 0, subjects: [] })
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
