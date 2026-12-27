import { courseLimits, dayMs, newId, noSubject, type Course, type CourseList, type CoursePage, type LearnerHome, type Subject } from '@testready/shared'
import { describe, expect, it } from 'vitest'
import { Courses } from '../src/learning/study/courses'
import { expectStatus, json } from './helpers/api'
import { lectureFixture } from './helpers/authoring'
import { rowsRead, sql } from './helpers/fixtures'
import { lessonSave, sampleLesson } from './helpers/lessons'
import { organization, sessionDigestOf, type TestMember, type TestOrganization } from './helpers/organizations'
import { choices, practising, publishExam, publishSet } from './helpers/practice'

/** What someone finds, and does about it. */
const finding = (org: TestOrganization, who: TestMember) => {
  const home = async (): Promise<LearnerHome> => json(await org.call(who, `/home?today=${Math.floor(Date.now() / dayMs) * dayMs}`))
  const courses = async (query = ''): Promise<CourseList> => json(await org.call(who, `/courses${query}`))
  return {
    home, courses,
    /** Their courses: those given to them and not begun, then the others. */
    mine: async () => { const read = await home(); return [read.given.map(course => course.title), read.courses.map(course => course.title)] },
    titles: async (query = '') => (await courses(query)).items.map(course => course.title),
    course: async (id: string): Promise<CoursePage> => json(await org.call(who, `/courses/${id}`)),
    choose: (id: string, shown: boolean) => org.call(who, `/courses/${id}/home`, 'PUT', { shown }),
    found: async (kind: string, query: string) => (await json(await org.call(who, `/${kind}?${query}`))).items.map((item: { title: string }) => item.title),
  }
}

/** An organization with open courses of these titles, each with a practice set of its name. */
async function courseFixture(...titles: string[]) {
  const org = await organization()
  const ids: Record<string, string> = {}
  const sets: Record<string, string> = {}
  for (const title of titles) {
    ids[title] = await org.collection(title)
    sets[title] = await publishSet(org, ids[title], choices(2), { title: `${title} questions` })
    await org.open(ids[title])
  }
  return { org, ids, sets }
}

describe('Home', () => {
  it('has the courses given to someone or their group, and none that is only open to everyone', async () => {
    const { org, ids, sets } = await courseFixture('Alone', 'Class', 'Everyone', 'Free part', 'Known', 'Hidden')
    const alice = await org.member('alice')
    const group = await org.group('First-years', alice.id)
    await org.give(alice.id, 'learner', ids.Alone)
    await org.give(group, 'practice-learner', ids.Class)
    await org.give(org.id, 'learner', ids.Everyone)
    await org.give(group, 'preview-visitor', ids['Free part'])
    await org.give(group, 'practice-learner', sets['Free part'])
    await org.give(alice.id, 'preview-visitor', ids.Known)
    const { home, courses, mine } = finding(org, alice)
    expect((await home()).given.map(({ title, group: through, opens }) => [title, through, opens])).toEqual([['Alone', null, 'whole'], ['Class', 'First-years', 'whole'], ['Free part', 'First-years', 'part']])
    expect((await courses()).items.map(({ title, opens, home: on }) => [title, opens, on])).toEqual(
      [['Alone', 'whole', true], ['Class', 'whole', true], ['Everyone', 'whole', false], ['Free part', 'part', true], ['Known', 'none', false]])
    // A role taken away takes the course off, and nothing was written for the member.
    await sql('DELETE FROM role_assignments WHERE organization_id = ? AND principal_id = ?', org.id, group)
    expect(await mine()).toEqual([['Alone'], []])
    await org.open(ids.Alone!, false)
    expect(await home()).toMatchObject({ given: [], courses: [], total: 0 })
    // Someone who works on a course, or runs the organization, was not given it to study.
    const author = await org.member('author')
    await org.give(author.id, 'author', ids.Class)
    expect(await finding(org, author).mine()).toEqual([[], []])
    expect(await finding(org, org.owner).mine()).toEqual([[], []])
  })

  it('has a course while its member wants it there, whatever they study', async () => {
    const { org, ids, sets } = await courseFixture('First', 'Second', 'Third')
    const alice = await org.member('alice', 'learner')
    const { mine, choose, home } = finding(org, alice)
    expect(await mine()).toEqual([[], []])
    expect((await json(await choose(ids.Second!, true))).course).toMatchObject({ id: ids.Second, home: true })
    await expectStatus(choose(ids.Second!, true), 200)
    // Trying what is open to them puts nothing on their Home: they choose, and the last used comes first.
    const begun = await practising(org, alice).start({ kind: 'set', setId: sets.Third!, mode: 'sequential' })
    expect(await mine()).toEqual([[], ['Second']])
    await expectStatus(choose(ids.Third!, true), 200)
    expect(await mine()).toEqual([[], ['Third', 'Second']])
    expect((await json(await choose(ids.Third!, false))).course.home).toBe(false)
    await practising(org, alice).answer(begun, 'B')
    expect(await mine()).toEqual([[], ['Second']])
    expect((await home()).total).toBe(1)
    // It is one's own to choose, for a course that opens.
    expect(await finding(org, await org.member('bob', 'learner')).mine()).toEqual([[], []])
    const visitor = await org.member('visitor')
    await expectStatus(finding(org, visitor).choose(ids.First!, true), 404)
    await org.give(visitor.id, 'preview-visitor', ids.First)
    await expectStatus(finding(org, visitor).choose(ids.First!, true), 404)
    await expectStatus(org.call(alice, `/courses/${ids.First}/home`, 'PUT', {}), 400)
  })

  it('begins at the first lecture of a course that was given', async () => {
    const { org, collection, lecture, learning, publishAll } = await lectureFixture()
    await publishAll()
    const alice = await org.member('alice')
    await org.give(alice.id, 'learner', collection)
    expect(await finding(org, alice).home()).toMatchObject({ resume: { lecture: { id: lecture }, learning: { id: learning, alone: true }, step: 0 }, given: [{ id: collection, cover: lecture }] })
  })
})

describe('Explore', () => {
  it('goes by the organization\'s subjects, counting what each person can reach', async () => {
    const { org, ids } = await courseFixture('Welding', 'Algebra', 'Botany', 'Assembly')
    const subjects: Subject[] = [{ id: newId(), name: 'Trades' }, { id: newId(), name: 'Science' }]
    const save = (value: Subject[], expected: Subject[]) => org.call(org.owner, '/settings/subjects', 'PUT', { value, expected })
    expect((await json(await save(subjects, []))).subjects).toEqual(subjects)
    expect((await json(await save([], []), 409)).current).toEqual(subjects)
    const describeCourse = (title: string, subjectId: string | null, revision = 0) => org.call(org.owner, `/collections/${ids[title]}`, 'PUT', { title, summary: `About ${title}.`, subjectId, revision })
    for (const title of ['Welding', 'Assembly']) await expectStatus(describeCourse(title, subjects[0]!.id), 200)
    await expectStatus(describeCourse('Botany', subjects[1]!.id), 200)
    expect((await json(await describeCourse('Algebra', newId()), 409)).error).toBe('source_unavailable')
    const alice = await org.member('alice')
    for (const title of ['Welding', 'Assembly', 'Algebra']) await org.give(alice.id, 'learner', ids[title])
    const { courses, titles, home } = finding(org, alice)
    const all = await courses()
    expect(all.items.map(({ title, summary, subject }) => [title, summary, subject?.name])).toEqual([['Assembly', 'About Assembly.', 'Trades'], ['Welding', 'About Welding.', 'Trades'], ['Algebra', '', undefined]])
    expect(all.subjects).toEqual([{ subject: subjects[0], courses: 2 }, { subject: null, courses: 1 }])
    expect((await home()).subjects).toEqual(all.subjects)
    expect([await titles(`?subject=${subjects[0]!.id}`), await titles(`?subject=${subjects[1]!.id}`), await titles(`?subject=${noSubject}`)]).toEqual([['Assembly', 'Welding'], [], ['Algebra']])
    // A subject taken away leaves its courses, in none.
    await expectStatus(save([subjects[1]!], subjects), 200)
    expect((await courses()).items.map(course => course.subject)).toEqual([null, null, null])
    expect((await org.call(alice, '/settings/subjects', 'PUT', { value: [], expected: [subjects[1]] })).status).toBe(404)
  })

  it('finds courses, and what is in them, by words in their titles, within what the person may know of', async () => {
    const fixture = await lectureFixture()
    const { org, collection, author, addLecture, publish, publishAll } = fixture
    await publishAll()
    const second = await addLecture('Кошка und Äpfel')
    await expectStatus(author(`/lectures/${second}/lesson`, 'PUT', lessonSave(0, sampleLesson())), 200)
    await expectStatus(publish(['lecture', second, 1]), 200)
    const set = await publishSet(org, collection, choices(2), { title: 'Physics drills' })
    await publishExam(org, collection, [{ setId: set, count: 1 }])
    const other = await org.collection('Applied physics')
    await org.open(other)
    const [alice, visitor, stranger] = [await org.member('alice'), await org.member('visitor'), await org.member('stranger')]
    await org.give(alice.id, 'learner', collection)
    await org.give(visitor.id, 'preview-visitor', collection)
    const [learner, guest, nobody] = [finding(org, alice), finding(org, visitor), finding(org, stranger)]
    expect(await learner.titles('?q=PHYS')).toEqual(['Physics'])
    expect(await finding(org, org.owner).titles('?q=phys')).toEqual(['Applied physics', 'Physics'])
    expect([await learner.found('lectures', 'q=practise'), await learner.found('lectures', 'q=кошка'), await learner.found('lectures', 'q=nothing')]).toEqual([['Study and practise'], ['Кошка und Äpfel'], []])
    expect([await learner.found('learnings', 'q=found'), await learner.found('practice/sets', 'q=drill'), await learner.found('practice/exams', 'q=mock')]).toEqual([['Foundations'], ['Physics drills'], ['Mock exam']])
    // What someone may only know of is found, and does not open.
    expect((await json(await org.call(visitor, '/lectures?q=practise'))).items).toMatchObject([{ title: 'Study and practise', course: { id: collection, title: 'Physics' }, opens: false }])
    expect(await guest.titles()).toEqual(['Physics'])
    for (const [kind, query] of [['courses', 'q=phys'], ['lectures', 'q=practise'], ['learnings', 'q=found'], ['practice/sets', 'q=drill'], ['practice/exams', 'q=mock']] as const) expect(await nobody.found(kind, query)).toEqual([])
    // The same lists keep to a course, or to the courses on their Home.
    expect([await learner.found('practice/sets', 'home=1'), await finding(org, org.owner).found('practice/sets', 'home=1'), await learner.found('practice/sets', `course=${newId()}`)]).toEqual([['Physics drills'], [], []])
    for (const query of ['?q=', `?q=${'a'.repeat(courseLimits.queryChars + 1)}`, '?subject=science', '?course=1']) expect((await org.call(alice, `/courses${query}`)).status).toBe(400)
  })

  it('pages through courses in order', async () => {
    const titles = Array.from({ length: courseLimits.page + 2 }, (_, index) => `Course ${String(index).padStart(2, '0')}`)
    const org = await organization()
    for (const title of titles) await org.open(await org.collection(title))
    const { courses } = finding(org, org.owner)
    const first = await courses()
    const rest = await courses(`?cursor=${first.nextCursor}`)
    expect([...first.items, ...rest.items].map(course => course.title)).toEqual(titles)
    expect([first.items.length, rest.nextCursor, rest.subjects]).toEqual([courseLimits.page, null, undefined])
  })

  it('asks about no lecture by itself for someone who may know of every course, and finds the courses once', async () => {
    const org = await organization()
    const [courses, each] = [30, 40]
    for (let made = 0; made < courses; made++) {
      const collection = await org.collection(`Course ${made}`)
      const learning = await org.learning(collection)
      const shelf = newId()
      await sql(`INSERT INTO resources (organization_id, id, kind, parent_id) VALUES (?, ?, 'module', ?)`, org.id, shelf, learning)
      await sql(`INSERT INTO learning_modules (organization_id, id, learning_id, draft, published_revision, publication) VALUES (?, ?, ?, '{}', 0, '{}')`, org.id, shelf, learning)
      const ids = JSON.stringify(Array.from({ length: each }, () => newId()))
      await sql(`INSERT INTO resources (organization_id, id, kind, parent_id) SELECT ?, value, 'lecture', ? FROM json_each(?)`, org.id, shelf, ids)
      await sql(`INSERT INTO learning_lectures (organization_id, id, learning_id, module_id, draft, published_revision, publication, published_module_id) SELECT ?1, value, ?2, ?3, '{}', 0, '{}', ?3 FROM json_each(?4)`, org.id, learning, shelf, ids)
      await org.open(collection)
    }
    await org.give(org.id, 'preview-visitor')
    const visitor = await org.member('visitor')
    const session = await sessionDigestOf(visitor)
    let list: CourseList | undefined
    const read = await rowsRead(async db => { list = await new Courses({ db, organization: org.id, session } as never).list(null, {}) })
    expect(list).toMatchObject({ subjects: [{ subject: null, courses }] })
    expect(list!.items.map(course => [course.opens, course.counts.lectures])).toEqual(Array(courseLimits.page).fill(['none', each]))
    // A lecture is counted with its module, and each course is found with a few rows more.
    expect(read).toBeLessThan(courseLimits.page * each * 3 + courses * 40)
  })
})

describe('a course\'s page', () => {
  it('has what is in it, and its learning whole while that is its only path', async () => {
    const fixture = await lectureFixture()
    const { org, collection, learning, lecture, publishAll } = fixture
    await publishAll()
    const set = await publishSet(org, collection, choices(3), { title: 'Drills' })
    await publishExam(org, collection, [{ setId: set, count: 1 }])
    const elsewhere = await org.collection('Elsewhere')
    await publishSet(org, elsewhere, choices(1), { title: 'Not here' })
    await org.open(elsewhere)
    const alice = await org.member('alice', 'learner')
    const { course } = finding(org, alice)
    const read = await course(collection)
    expect(read).toMatchObject({ course: { title: 'Physics', opens: 'whole', counts: { lectures: 1, sets: 1, exams: 1, materials: 0 }, cover: lecture, note: null } satisfies Partial<Course>, path: { id: learning, alone: true } })
    expect([read.paths.items.map(item => item.id), read.sets.items.map(item => item.title), read.exams.items.map(item => item.title)]).toEqual([[learning], ['Drills'], ['Mock exam']])
    // What someone makes in it for themselves is beside the course's own path, not instead of it.
    const { id: maker } = await json(await org.call(org.owner, '/roles', 'POST', { name: 'Maker', permissions: ['learning.view', 'learning.create'] }), 201)
    await org.give(alice.id, maker, org.id)
    const own = newId()
    await expectStatus(org.call(alice, `/authoring/learnings/${own}`, 'PUT', { title: 'Mine', description: '', references: [], collectionId: collection, owned: true, revision: null }), 200)
    expect(await course(collection)).toMatchObject({ path: { id: learning }, paths: { items: [{ id: learning }, { id: own, owned: true }] } })
    await expectStatus(org.call(alice, `/authoring/learnings/${own}`, 'DELETE'), 204)
    await (await lectureFixture({}, org, collection)).publishAll()
    expect(await course(collection)).toMatchObject({ path: null, paths: { items: [{}, {}] } })
    // One may know of a course without opening it, and of others nothing.
    const [visitor, stranger] = [await org.member('visitor'), await org.member('stranger')]
    await org.give(visitor.id, 'preview-visitor', collection)
    await expectStatus(org.call(org.owner, `/collections/${collection}/access-note`, 'PUT', { accessNote: 'Ask us.', revision: 0 }), 200)
    expect(await finding(org, visitor).course(collection)).toMatchObject({ course: { opens: 'none', note: 'Ask us.', cover: null }, paths: { items: [] }, path: null, sets: { items: [{ title: 'Drills', locked: { note: 'Ask us.' } }] } })
    await expectStatus(org.call(stranger, `/courses/${collection}`), 404)
    await org.open(collection, false)
    await expectStatus(org.call(alice, `/courses/${collection}`), 404)
  })
})
