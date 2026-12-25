import { accessRequestLimits, dayMs, newId, type AccessRequest, type CourseList, type CoursePage, type FoundLecture, type ItemPage, type LearnerMaterial, type LearnerSet, type LearningOverview, type LearnerHome, type OwnAccessRequest, type PlaceAccess } from '@testready/shared'
import { env } from 'cloudflare:workers'
import { describe, expect, it } from 'vitest'
import { expectStatus, json } from './helpers/api'
import { citedMaterial, lectureFixture, type LectureFixture } from './helpers/authoring'
import { sql } from './helpers/fixtures'
import { organization, type TestMember } from './helpers/organizations'
import { choices, practising, publishExam, publishSet } from './helpers/practice'

/** Copies of the fixture's published lecture, with its lesson, so that its module holds `total` lectures. All their ids, in order. */
async function lecturesOf({ org, lecture, module }: LectureFixture, total: number) {
  const copies = JSON.stringify(Array.from({ length: total - 1 }, (_, index) => ({ id: newId(), title: `Lecture ${index + 2}`, position: index + 2 })))
  const columns = async (table: string, changed: Record<string, string>) => {
    const { results } = await env.DB.prepare('SELECT name FROM pragma_table_info(?)').bind(table).all<{ name: string }>()
    return [results.map(({ name }) => name).join(', '), results.map(({ name }) => changed[name] ?? `source.${name}`).join(', ')]
  }
  const publication = "json_set(source.publication, '$.title', copy.value ->> 'title', '$.position', copy.value ->> 'position')"
  await sql("INSERT INTO resources (organization_id, id, kind, parent_id) SELECT ?, value ->> 'id', 'lecture', ? FROM json_each(?)", org.id, module, copies)
  for (const [table, key, changed] of [['learning_lectures', 'id', { id: "copy.value ->> 'id'", publication }], ['lecture_pages', 'lecture_id', { lecture_id: "copy.value ->> 'id'" }]] as const) {
    const [names, values] = await columns(table, changed)
    await sql(`INSERT INTO ${table} (${names}) SELECT ${values} FROM ${table} source JOIN json_each(?) copy WHERE source.organization_id = ? AND source.${key} = ?`, copies, org.id, lecture)
  }
  return [lecture, ...(JSON.parse(copies) as { id: string }[]).map(({ id }) => id)]
}

describe('a course of a hundred lectures, ten of them free', () => {
  it('opens the ten to every member who may know of it, and the rest to those given the course', async () => {
    const fixture = await lectureFixture()
    const { org, collection, learning, publishAll } = fixture
    await publishAll()
    const ids = await lecturesOf(fixture, 100)
    const free = ids.filter((_, index) => index % 10 === 0)
    for (const id of free) await org.opening(id, 'free')
    // Everyone may find the course, and nobody is given it but its class.
    await org.give(org.id, 'preview-visitor')
    const [visitor, buyer, outsider] = [await org.member('visitor'), await org.member('buyer'), await org.member('outsider')]
    await org.give(await org.group('Class of the course', buyer.id), 'learner', collection)
    await org.call(outsider, '/session')
    const seen = async (who: TestMember) => {
      const page: CoursePage = await json(await org.call(who, `/courses/${collection}`))
      return { opens: page.course.opens, lectures: page.course.counts.lectures, open: page.path!.lectures.map(({ id }) => id), locked: page.path!.locked?.lectures.length ?? 0 }
    }
    expect(await seen(visitor)).toEqual({ opens: 'part', lectures: 100, open: free, locked: 90 })
    expect(await seen(buyer)).toEqual({ opens: 'whole', lectures: 100, open: ids, locked: 0 })

    // Studying a free lecture takes nothing but opening it; a locked one refuses its pages, its place and its picture.
    const at = (id: string) => `/learnings/${learning}/lectures/${id}`
    const place = (who: TestMember, id: string) => org.call(who, `${at(id)}/progress`, 'PUT', { revision: 1, step: 1 })
    await expectStatus(org.call(visitor, at(free[3]!)), 200)
    await expectStatus(place(visitor, free[3]!), 204)
    for (const refused of [org.call(visitor, at(ids[1]!)), place(visitor, ids[1]!)]) await expectStatus(refused, 404)
    const pictures = (await json(await org.call(visitor, `/lecture-pictures?of=${free[0]},${ids[1]}`))).items
    expect(pictures.map(({ lecture }: { lecture: string }) => lecture)).toEqual([free[0]])
    await expectStatus(org.call(buyer, at(ids[1]!)), 200)

    // Explore names them all, and says which open. Home goes on with the lecture, and has the course once they want it there.
    const found: ItemPage<FoundLecture> = await json(await org.call(visitor, '/lectures?q=Lecture'))
    expect(found.items.filter(({ opens }) => opens).map(({ id }) => id).every(id => free.includes(id))).toBe(true)
    expect(found.items.some(({ opens }) => !opens)).toBe(true)
    const home = async (): Promise<LearnerHome> => json(await org.call(visitor, `/home?today=${Math.floor(Date.now() / dayMs) * dayMs}`))
    expect(await home()).toMatchObject({ resume: { lecture: { id: free[3] } }, given: [], courses: [] })
    await expectStatus(org.call(visitor, `/courses/${collection}/home`, 'PUT', { shown: true }), 200)
    expect(await home()).toMatchObject({ courses: [{ id: collection, opens: 'part', cover: free[0] }] })
    // Given the course, they go on in it where they were.
    await org.give(visitor.id, 'learner', collection)
    expect(await seen(visitor)).toMatchObject({ opens: 'whole', locked: 0 })
    expect((await home()).resume).toMatchObject({ lecture: { id: free[3] }, step: 1 })
  })
})

describe('who can open an item', () => {
  it('keeps one course out of what a role in the whole organization opens, everywhere it could be met', async () => {
    const fixture = await lectureFixture()
    const { org, collection, learning, lecture, publishAll } = fixture
    await publishAll()
    const set = await publishSet(org, collection, choices(2), { title: 'Drills' })
    const exam = await publishExam(org, collection, [{ setId: set, count: 1 }])
    const [alice, bob] = [await org.member('alice', 'learner'), await org.member('bob', 'learner')]
    await org.give(bob.id, 'learner', collection)
    await org.opening(collection, 'given')
    const read = async (who: TestMember) => {
      const courses: CourseList = await json(await org.call(who, '/courses'))
      const sets: ItemPage<LearnerSet> = await json(await org.call(who, '/practice/sets'))
      return [courses.items.map(({ opens }) => opens), sets.items.map(({ locked }) => locked !== null)]
    }
    expect(await read(alice)).toEqual([['none'], [true]])
    expect(await read(bob)).toEqual([['whole'], [false]])
    const alices = practising(org, alice)
    await expectStatus(alices.tryStart({ kind: 'set', setId: set, mode: 'sequential' }), 403)
    await expectStatus(alices.tryStart({ kind: 'exam', examId: exam, revision: 0 }), 403)
    for (const path of [`/learnings/${learning}`, `/learnings/${learning}/lectures/${lecture}`]) await expectStatus(org.call(alice, path), 404)
    // One set of it may still be free, and makes the course one that opens in part.
    await org.opening(set, 'free')
    expect(await read(alice)).toEqual([['part'], [false]])
    await alices.start({ kind: 'set', setId: set, mode: 'sequential' })
    // In a course that opens as a whole, one lecture for those given it leaves the rest open.
    await org.opening(set, null, 'free')
    await org.opening(collection, null, 'given')
    await org.opening(lecture, 'given')
    expect(await read(alice)).toEqual([['part'], [false]])
    const overview: LearningOverview = (await json(await org.call(alice, `/learnings/${learning}`))).learning
    expect([overview.lectures, overview.locked?.lectures.map(({ id }) => id)]).toEqual([[], [lecture]])
    // An item not published says nothing of itself.
    await expectStatus(fixture.author(`/lectures/${lecture}/publication`, 'DELETE'), 200)
    expect((await read(alice))[0]).toEqual(['whole'])
  })

  it('opens study materials as the rest of a course, one by one', async () => {
    const org = await organization()
    const [physics, chemistry] = [await org.collection('Physics'), await org.collection('Chemistry')]
    for (const collection of [physics, chemistry]) await org.open(collection)
    const [guide] = await citedMaterial(org, physics, 'Winding text.')
    const [book] = await citedMaterial(org, physics, 'The whole book.')
    const [other] = await citedMaterial(org, chemistry, 'Bonds.')
    const [reader, visitor, day, stranger] = [await org.member('reader'), await org.member('visitor'), await org.member('day'), await org.member('stranger')]
    await org.give(reader.id, 'learner', physics)
    await org.give(visitor.id, 'preview-visitor', physics)
    await org.give(await org.group('Day class', day.id), 'learner', chemistry)
    const listed = async (who: TestMember, query = ''): Promise<ItemPage<LearnerMaterial>> => json(await org.call(who, `/materials${query}`))
    const seen = async (who: TestMember) => Object.fromEntries((await listed(who)).items.map(({ id, locked }) => [id, locked ? 'locked' : 'open']))
    const text = (who: TestMember, { materialId }: { materialId: string }) => org.call(who, `/materials/${materialId}/revisions/0`)
    expect(await seen(reader)).toEqual({ [guide!.materialId]: 'open', [book!.materialId]: 'open' })
    expect(await seen(visitor)).toEqual({ [guide!.materialId]: 'locked', [book!.materialId]: 'locked' })
    expect(await seen(day)).toEqual({ [other!.materialId]: 'open' })
    expect(await seen(stranger)).toEqual({})
    // The guide is free, and the book for those given it.
    await org.opening(guide!.materialId, 'free')
    await org.opening(book!.materialId, 'given')
    expect(await seen(reader)).toEqual({ [guide!.materialId]: 'open', [book!.materialId]: 'locked' })
    expect(await seen(visitor)).toEqual({ [guide!.materialId]: 'open', [book!.materialId]: 'locked' })
    await expectStatus(text(visitor, guide!), 200)
    for (const [who, material] of [[visitor, book!], [reader, book!], [day, guide!]] as const) await expectStatus(text(who, material), 404)
    // It makes the course one that opens in part, and the book can be asked for itself.
    const course = async (who: TestMember) => { const { items }: CourseList = await json(await org.call(who, '/courses')); return items.map(({ opens, counts }) => [opens, counts.materials]) }
    expect([await course(visitor), await course(reader)]).toEqual([[['part', 2]], [['part', 2]]])
    expect((await json(await org.call(reader, `/requests/${book!.materialId}`))).place).toEqual({ id: book!.materialId, kind: 'material', name: 'Reference' })
    const page: CoursePage = await json(await org.call(reader, `/courses/${physics}`))
    expect(page.materials.items.map(({ id }) => id)).toEqual([guide!.materialId, book!.materialId])
    expect((await listed(reader, '?q=nothing')).items).toEqual([])
    expect((await json(await org.call(reader, `/materials/${book!.materialId}/published`))).material).toMatchObject({ title: 'Reference', view: null, collection: { id: physics }, locked: { note: '' } })
    await expectStatus(org.call(day, `/materials/${guide!.materialId}/published`), 404)
    // Withdrawn, it is there for nobody.
    await expectStatus(org.call(org.owner, `/materials/${guide!.materialId}/publication`, 'DELETE'), 200)
    expect(await seen(visitor)).toEqual({ [book!.materialId]: 'locked' })
  })

  it('is changed by those who decide who learns there, from what they saw, and leaves a record', async () => {
    const { org, collection, module, lecture, publishAll } = await lectureFixture()
    await publishAll()
    const elsewhere = await org.collection('Elsewhere')
    const [lead, other, author] = [await org.member('lead'), await org.member('other'), await org.member('author')]
    await org.give(lead.id, 'content-manager', collection)
    await org.give(other.id, 'content-manager', elsewhere)
    await org.give(author.id, 'author', collection)
    const change = (who: TestMember, item: string, opening: string | null, expected: string | null = null) => org.call(who, `/access/${item}/opening`, 'PUT', { opening, expected })
    expect((await json(await change(lead, module, 'free'))).opening).toEqual({ own: 'free', above: null, edit: true })
    expect((await json(await change(lead, module, 'given', null), 409)).current).toMatchObject({ own: 'free' })
    await expectStatus(change(lead, collection, 'given'), 200)
    const at = async (who: TestMember, item: string): Promise<PlaceAccess> => json(await org.call(who, `/access/${item}`))
    expect((await at(lead, lecture)).opening).toEqual({ own: null, above: { opening: 'free', place: { id: module, kind: 'module', name: 'Topic' } }, edit: true })
    expect((await at(lead, module)).opening).toMatchObject({ own: 'free', above: { opening: 'given', place: { id: collection } } })
    // Staff of another course, authors, and items without an opening.
    await expectStatus(change(other, module, null, 'free'), 404)
    await expectStatus(change(author, module, null, 'free'), 403)
    await expectStatus(change(lead, module, 'closed'), 400)
    await expectStatus(change(org.owner, org.id, 'free'), 404)
    expect(await at(org.owner, org.id)).toMatchObject({ opening: null, courses: { published: 1, given: 1 } })
    expect((await org.audited()).filter(({ action }) => action === 'access.opening_changed').map(({ actor, target, detail }) => [actor, target, JSON.parse(detail!)])).toEqual([
      [lead.id, module, { before: null, opening: 'free' }], [lead.id, collection, { before: null, opening: 'given' }]])
  })
})

describe('asking for access', () => {
  it('asks for what opens the item, waits for whoever may give it, and ends when it is given', async () => {
    const { org, collection, lecture, module, learning, publishAll } = await lectureFixture()
    await publishAll()
    const elsewhere = await org.collection('Elsewhere')
    const [alice, buyer, lead, other, author, stranger] = [await org.member('alice', 'preview-visitor'), await org.member('buyer'), await org.member('lead'), await org.member('other'), await org.member('author'), await org.member('stranger')]
    await org.give(buyer.id, 'learner', collection)
    await org.give(lead.id, 'content-manager', collection)
    await org.give(other.id, 'content-manager', elsewhere)
    await org.give(author.id, 'author', collection)
    const own = async (who: TestMember, item: string): Promise<OwnAccessRequest> => json(await org.call(who, `/requests/${item}`))
    const ask = (who: TestMember, item: string, words = '') => org.call(who, `/requests/${item}`, 'PUT', { words })
    const waiting = async (who: TestMember): Promise<AccessRequest[]> => (await json(await org.call(who, '/requests'))).items
    const count = async (who: TestMember) => (await json(await org.call(who, '/session'))).accessRequests

    // From a lecture of a course she was not given, she asks for the course.
    const course = { id: collection, kind: 'collection', name: 'Physics' }
    expect(await own(alice, lecture)).toEqual({ place: course, request: null })
    expect((await json(await ask(alice, lecture, 'For my exam in May.')))).toEqual({ place: course, request: { words: 'For my exam in May.', askedAt: expect.any(Number), declined: null } })
    await expectStatus(ask(alice, collection, 'For my exam in June.'), 200)
    expect(await waiting(lead)).toEqual([{ member: { id: alice.id, name: 'alice' }, item: course, course: { id: collection, title: 'Physics' }, words: 'For my exam in June.', askedAt: expect.any(Number) }])
    // Who may not know of the course is told of nothing, and only who may give it there is asked.
    for (const refused of [org.call(stranger, `/requests/${lecture}`), ask(stranger, lecture), ask(alice, newId())]) await expectStatus(refused, 404)
    expect([await count(lead), await count(org.owner), await count(other), await count(alice)]).toEqual([1, 1, 0, 0])
    expect(await waiting(other)).toEqual([])
    for (const who of [author, alice]) await expectStatus(org.call(who, '/requests'), 403)
    const decline = (who: TestMember, member = alice.id, item = collection) => org.call(who, `/requests/${item}/${member}/refusal`, 'PUT', { reason: 'The class is full.' })
    await expectStatus(decline(other), 404)
    await expectStatus(decline(author), 403)

    // Given a role there, she has the course as anything given to her, and nothing waits any more.
    await expectStatus(org.call(lead, `/access/${collection}/${alice.id}/learner`, 'PUT', { expiresAt: null }), 204)
    expect(await own(alice, lecture)).toEqual({ place: null, request: null })
    expect([await waiting(lead), await count(lead)]).toEqual([[], 0])
    expect((await json(await org.call(alice, `/home?today=${Math.floor(Date.now() / dayMs) * dayMs}`))).given).toMatchObject([{ id: collection }])
    await expectStatus(org.call(alice, `/learnings/${learning}/lectures/${lecture}`), 200)

    // A module only for those given it is asked for itself, by someone who has the course.
    await org.opening(module, 'given')
    expect((await json(await ask(buyer, lecture))).place).toEqual({ id: module, kind: 'module', name: 'Topic' })
    expect(await waiting(lead)).toMatchObject([{ member: { id: buyer.id }, item: { id: module }, course: { id: collection } }])
    // Let in some other way, or once it is not published, they wait for nobody.
    const class_ = await org.group('Class', buyer.id)
    await org.give(class_, 'learner', module)
    expect(await waiting(lead)).toEqual([])
    expect((await org.audited()).map(({ action }) => action)).not.toContain('access.request_declined')
  })

  it('may be declined with a reason, and asked again some days later', async () => {
    const { org, ids } = await (async () => {
      const made = await lectureFixture()
      await made.publishAll()
      return { org: made.org, ids: { course: made.collection } }
    })()
    const alice = await org.member('alice', 'preview-visitor')
    const ask = async (): Promise<OwnAccessRequest> => json(await org.call(alice, `/requests/${ids.course}`, 'PUT', { words: '' }))
    await ask()
    await expectStatus(org.call(org.owner, `/requests/${ids.course}/${alice.id}/refusal`, 'PUT', { reason: 'The class is full.' }), 204)
    await expectStatus(org.call(org.owner, `/requests/${ids.course}/${alice.id}/refusal`, 'PUT', { reason: 'Twice.' }), 403)
    const { request } = await ask()
    expect(request).toMatchObject({ declined: { reason: 'The class is full.', againAt: expect.any(Number) } })
    // Taking back a request that was declined does not make room for another at once.
    await expectStatus(org.call(alice, `/requests/${ids.course}`, 'DELETE'), 204)
    expect((await ask()).request?.declined).not.toBeNull()
    await sql('UPDATE access_requests SET declined_at = declined_at - ? WHERE organization_id = ?', accessRequestLimits.againAfterDays * dayMs, org.id)
    expect((await ask()).request?.declined).toBeNull()
    await expectStatus(org.call(alice, `/requests/${ids.course}`, 'DELETE'), 204)
    expect((await json(await org.call(alice, `/requests/${ids.course}`))).request).toBeNull()
    expect((await org.audited()).filter(({ action }) => action === 'access.request_declined').map(({ target, detail }) => [target, JSON.parse(detail!)])).toEqual([[alice.id, { scope: ids.course, scopeName: 'Physics' }]])
  })

  it('has so many of one member wait at a time', async () => {
    const { org, collection, publishAll } = await lectureFixture()
    await publishAll()
    const alice = await org.member('alice', 'preview-visitor')
    const others = Array.from({ length: accessRequestLimits.waiting }, () => newId())
    await sql(`INSERT INTO resources (organization_id, id, kind, parent_id) SELECT ?1, value, 'collection', ?1 FROM json_each(?2)`, org.id, JSON.stringify(others))
    await sql(`INSERT INTO access_requests (organization_id, member_id, resource_id, words, asked_at) SELECT ?, ?, value, '', 0 FROM json_each(?)`, org.id, alice.id, JSON.stringify(others))
    expect(await json(await org.call(alice, `/requests/${collection}`, 'PUT', { words: '' }), 409)).toEqual({ error: 'requests_full' })
    await expectStatus(org.call(alice, `/requests/${others[0]}`, 'DELETE'), 204)
    await expectStatus(org.call(alice, `/requests/${collection}`, 'PUT', { words: '' }), 200)
  })
})
