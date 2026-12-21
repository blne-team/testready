import { env } from 'cloudflare:workers'
import { beforeAll, describe, expect, it } from 'vitest'
import { newId, pageLimits, type AuditEvent, type CollectionPreview, type PreviewItem } from '@testready/shared'
import { seedModelProfile } from './helpers/ai'
import { api, call, expectStatus, json, manage } from './helpers/api'
import {
  auditEvents, command, count, group, publishedPractice, question, signedIn, sql, startAttempt, unique, choose, practiceSetSave } from './helpers/fixtures'
import { sampleLesson, lessonSave } from './helpers/lessons'
import { learningFixture, prepareNarration } from './helpers/learning'
import { modelProvider } from './helpers/model-provider'
import { askTutor, conversationPath, explainPractice, explainSearch, requestText } from './helpers/tutor'

beforeAll(() => seedModelProfile('openai/gpt-4o', 'openrouter'))

const learning = ['learning.view', 'practice.view', 'practice.submit', 'search.view']
const tutors = ['learning.explain', 'practice.answers', 'practice.explain', 'search.explain']

/** The collection's revision, as the workspace lists it to `cookie`. */
async function collectionRevision(cookie: string, collection: string): Promise<number> {
  const { collections } = await json(await manage(cookie, `/collections?id=${collection}`))
  return collections.find((entry: { id: string }) => entry.id === collection).revision
}

/** Saves the collection's preview as `cookie`, at the collection's current revision unless `revision` is given. */
async function savePreview(cookie: string, collection: string, preview: { groupIds: string[]; items: PreviewItem[]; paidNote?: string }, revision?: number) {
  return manage(cookie, `/collections/${collection}/preview`, 'PUT',
    { paidNote: '', ...preview, revision: revision ?? await collectionRevision(cookie, collection) })
}

const exam = (slug: string) => ({ title: 'Preview mock exam', minutes: 30, passPercent: 60, sections: [{ slug, count: 1 }] })

/**
 * A published, group-restricted collection (the learning fixture's) with content in and out of its preview:
 * - practice sets: `cited` (the fixture's, which the lecture's checkpoint uses), `shown` and `withheld`, whose
 *   questions carry `term` for Search;
 * - exams `shownExam` (on `shown`) and `withheldExam` (on `withheld`);
 * - the staff learning with the fixture's module and lecture (`moduleId`, `lectureId`, citing the material) and a second
 *   module and lecture (`hiddenModule`, `hiddenLecture`); a second staff learning (`hiddenLearning`) with a module.
 * A `visitor` belongs to the preview group, a `member` to the audience and an `outsider` to neither; all hold the
 * learning grants and the tutor grants. Nothing is in the preview until `preview` saves it.
 */
async function previewFixture() {
  const fixture = await learningFixture()
  const { staff, practice, learningId, moduleId, lectureId, revision, lectureDetails, author: staffAuthor } = fixture
  const collection = practice.collection
  const term = `preview${newId().replaceAll('-', '')}`

  await expectStatus(staffAuthor(`/learnings/${learningId}`, 'PATCH', { action: 'publish', revision: 0 }), 200)
  await expectStatus(staffAuthor(`/modules/${moduleId}`, 'PATCH', { action: 'publish', revision: 0 }), 200)
  await prepareNarration(staffAuthor, lectureId)
  await expectStatus(staffAuthor(`/lectures/${lectureId}`, 'PATCH', { action: 'publish', revision }), 200)

  const hiddenModule = newId()
  const hiddenLecture = newId()
  await expectStatus(staffAuthor(`/modules/${hiddenModule}`, 'PUT', { learningId, title: 'Hidden topic', description: '', revision: null }), 200)
  await expectStatus(staffAuthor(`/lectures/${hiddenLecture}`, 'PUT',
    { ...lectureDetails, title: 'Hidden lecture', practice: null, moduleId: hiddenModule, revision: null }), 200)
  await expectStatus(staffAuthor(`/lectures/${hiddenLecture}/lesson`, 'PUT', lessonSave(0, sampleLesson())), 200)
  await expectStatus(staffAuthor(`/modules/${hiddenModule}`, 'PATCH', { action: 'publish', revision: 0 }), 200)
  await prepareNarration(staffAuthor, hiddenLecture)
  await expectStatus(staffAuthor(`/lectures/${hiddenLecture}`, 'PATCH', { action: 'publish', revision: 1 }), 200)

  const hiddenLearning = newId()
  const otherModule = newId()
  await expectStatus(staffAuthor(`/learnings/${hiddenLearning}`, 'PUT', { ...fixture.learningInput, title: 'Second learning' }), 200)
  await expectStatus(staffAuthor(`/modules/${otherModule}`, 'PUT', { learningId: hiddenLearning, title: 'Other topic', description: '', revision: null }), 200)
  await expectStatus(staffAuthor(`/learnings/${hiddenLearning}`, 'PATCH', { action: 'publish', revision: 0 }), 200)
  await expectStatus(staffAuthor(`/modules/${otherModule}`, 'PATCH', { action: 'publish', revision: 0 }), 200)

  const publishSet = async (title: string, prompt: string) => {
    const id = newId()
    const questions = [question(prompt)]
    await expectStatus(manage(staff.cookie, `/practice-sets/${id}`, 'PUT', practiceSetSave({ collectionId: collection, title, questions, revision: null })), 200)
    await expectStatus(manage(staff.cookie, `/practice-sets/${id}/publish`, 'POST', { revision: 0 }), 200)
    return { slug: id, questions }
  }
  const shown = await publishSet('Shown set', `Shown question ${term}`)
  const withheld = await publishSet('Withheld set', `Withheld question ${term}`)
  const publishExam = async (slug: string) => {
    const id = newId()
    await expectStatus(manage(staff.cookie, `/exams/${id}`, 'PUT', { collectionId: collection, ...exam(slug), revision: null }), 200)
    await expectStatus(manage(staff.cookie, `/exams/${id}`, 'PATCH', { action: 'publish', revision: 0 }), 200)
    return id
  }
  const shownExam = await publishExam(shown.slug)
  const withheldExam = await publishExam(withheld.slug)

  const visitor = await signedIn('preview-visitor', { permissions: [...learning, ...tutors] })
  const member = await signedIn('preview-member', { permissions: [...learning, ...tutors] })
  const outsider = await signedIn('preview-outsider', { permissions: [...learning, ...tutors] })
  await fixture.admit(member)
  const visitors = await group(unique('Demo learners'), [], [visitor.id])

  /** The preview's items: the shown set and exam and the fixture's module, with `extra` items. */
  const items = (...extra: PreviewItem[]): PreviewItem[] => [
    { kind: 'practice_set', id: shown.slug }, { kind: 'exam', id: shownExam }, { kind: 'module', id: moduleId }, ...extra,
  ]
  return {
    ...fixture, collection, term, cited: { slug: practice.slug, questions: practice.questions }, shown, withheld, shownExam, withheldExam,
    hiddenModule, hiddenLecture, hiddenLearning, otherModule, visitor, member, outsider, visitors, items,
    hiddenLecturePath: `${fixture.learningPath}/lectures/${hiddenLecture}`,
    /** Saves the preview as staff: the visitors' group and `items()` unless told otherwise, with `paidNote`. */
    async preview(previewed = items(), groupIds = [visitors]) {
      await expectStatus(savePreview(staff.cookie, collection, { groupIds, items: previewed, paidNote }), 200)
    },
  }
}

type PreviewFixture = Awaited<ReturnType<typeof previewFixture>>

/** The note the fixture's preview gives its paid content. */
const paidNote = 'Members of the full course open this. Ask the front desk to join.'

/**
 * What `cookie` reads of the fixture's content in the learner pages, by id, among what other tests share: the sets and
 * exams it can open, and those it sees as paid content, with their notes.
 */
async function reach(fixture: PreviewFixture, cookie: string) {
  type Listed = { id?: string; slug?: string; paid: { note: string } | null }
  const ours = (ids: string[]) => (entry: { id?: string; slug?: string }) => ids.includes(entry.id ?? entry.slug!)
  const key = (entry: Listed) => entry.id ?? entry.slug!
  const listed = async (path: string, field: string, ids: string[]) => ((await json(await call(`${api}${path}`, { cookie })))[field] as Listed[]).filter(ours(ids))
  const allSets = await listed('/catalog/sets', 'sets', [fixture.cited.slug, fixture.shown.slug, fixture.withheld.slug])
  const allExams = await listed('/exams', 'exams', [fixture.shownExam, fixture.withheldExam])
  const learnings = (await json(await call(`${api}/learning`, { cookie }))).learnings
    .filter(ours([fixture.learningId, fixture.hiddenLearning])).map((entry: { id: string }) => entry.id)
  const overview = await call(fixture.learningPath, { cookie })
  const found = (await json(await call(`${api}/tools/search?q=${fixture.term}`, { cookie }))).matches.map((match: { item: { prompt: string } }) => match.item.prompt)
  const open = (entries: Listed[]) => entries.filter(entry => !entry.paid).map(key).sort()
  const paid = (entries: Listed[]) => entries.filter(entry => entry.paid).map(entry => [key(entry), entry.paid!.note]).sort()
  return {
    sets: open(allSets), exams: open(allExams), paidSets: paid(allSets), paidExams: paid(allExams),
    learnings: learnings.sort(), overview: overview.ok ? (await json(overview)).learning : overview.status, found: found.sort(),
  }
}

it('keeps the preview read focused on selections while paging modules of a chosen staff learning', async () => {
  const { staff, collection, learningId, visitors } = await previewFixture()
  const modules = Array.from({ length: pageLimits.collectionPreviewChoices + 1 }, () => newId())
  await env.DB.batch(modules.map((id, index) => env.DB.prepare(
    'INSERT INTO learning_modules (id, learning_id, draft) VALUES (?, ?, ?)',
  ).bind(id, learningId, JSON.stringify({ title: `ZZ Module ${String(index).padStart(3, '0')}`, position: index + 10 }))))
  const end = modules.at(-1)!
  await expectStatus(savePreview(staff.cookie, collection, { groupIds: [visitors], items: [{ kind: 'module', id: end }] }), 200)
  const path = `/collections/${collection}/preview`
  expect((await json(await manage(staff.cookie, path))).selected).toEqual([expect.objectContaining({ id: end, kind: 'module' })])
  const url = `${path}/choices?kind=module&learningId=${learningId}`
  const page = await json(await manage(staff.cookie, url))
  expect(page.choices).toHaveLength(pageLimits.collectionPreviewChoices)
  expect(page.choices).not.toContainEqual(expect.objectContaining({ id: end }))
  const next = await json(await manage(staff.cookie, `${url}&cursor=${encodeURIComponent(page.nextCursor)}`))
  expect(next.choices).toContainEqual(expect.objectContaining({ id: end }))
  expect(next.nextCursor).toBeNull()
})

describe('collection preview', () => {
  it('is edited with the audience grant in the collection’s scope, checked against the collection and audited', async () => {
    const { staff, collection, visitors, items, shown, withheldExam, materialId, hiddenModule, otherModule, learningId, moduleId } = await previewFixture()
    const empty = { groupIds: [] as string[], items: [] as PreviewItem[], paidNote: '' } satisfies CollectionPreview
    const read = async (cookie: string) => manage(cookie, `/collections/${collection}/preview`)
    const offered = await json(await read(staff.cookie))
    expect(offered.preview).toEqual(empty)
    expect(offered.selected).toEqual([])
    const page = async (kind: string, learning = '', cursor = '') => (await json(await manage(staff.cookie,
      `/collections/${collection}/preview/choices?${new URLSearchParams({ kind, ...(learning && { learningId: learning }), ...(cursor && { cursor }) })}`)))
    expect((await page('practice_set')).choices.map((set: { id: string }) => set.id)).toContain(shown.slug)
    expect((await page('exam')).choices.map((entry: { id: string }) => entry.id)).toContain(withheldExam)
    expect((await page('material')).choices).toEqual([expect.objectContaining({ id: materialId, published: true })])
    const staffLearnings = await json(await call(`${api}/learning/authoring/collections/${collection}/learnings`, { cookie: staff.cookie }))
    expect(staffLearnings.learnings).toContainEqual(expect.objectContaining({ id: learningId }))
    expect((await page('module', learningId)).choices.map((item: { id: string }) => item.id)).toEqual([moduleId, hiddenModule])
    expect((await page('module', learningId)).choices).not.toContainEqual(expect.objectContaining({ id: otherModule }))
    await expectStatus(manage(staff.cookie, `/collections/${collection}/preview/choices?kind=module`), 400)

    // Content editors read the preview, but changing it takes the audience grant.
    const editor = await signedIn('preview-editor', { role: 'manager', management: ['content.read', 'content.write', 'groups.read'] })
    expect((await json(await read(editor.cookie))).preview).toEqual(empty)
    await expectStatus(savePreview(editor.cookie, collection, { groupIds: [visitors], items: items() }), 403)
    const scoped = await signedIn('preview-audience-manager', { role: 'manager', management: ['groups.read'] })
    for (const permission of ['content.read', 'content.write', 'content.audience.write']) {
      await sql('INSERT INTO collection_management_grants (user_id, collection_id, permission) VALUES (?, ?, ?)', scoped.id, collection, permission)
    }
    const elsewhere = await publishedPractice(staff.cookie, [question('Another collection')])
    await expectStatus(savePreview(scoped.cookie, elsewhere.collection, empty, await collectionRevision(staff.cookie, elsewhere.collection)), 404)

    // Every item must be content of the collection: another collection's set, an unknown id, or a module of no staff learning.
    const own = await signedIn('preview-own-author', { permissions: ['learning.view', 'learning.create'] })
    await sql('INSERT INTO group_members (group_id, user_id) SELECT group_id, ? FROM collection_groups WHERE collection_id = ?', own.id, collection)
    const ownLearning = newId()
    const ownModule = newId()
    const ownAuthor = (path: string, method: string, body: unknown) => call(`${api}/learning/authoring${path}`, { cookie: own.cookie, method, body })
    await expectStatus(ownAuthor(`/learnings/${ownLearning}`, 'PUT', { title: 'Mine', description: '', references: [], collectionId: collection, revision: null, owned: true }), 200)
    await expectStatus(ownAuthor(`/modules/${ownModule}`, 'PUT', { learningId: ownLearning, title: 'Mine', description: '', revision: null }), 200)
    for (const foreign of [{ kind: 'practice_set', id: elsewhere.slug }, { kind: 'exam', id: newId() }, { kind: 'module', id: ownModule },
      { kind: 'material', id: shown.slug }] as PreviewItem[]) {
      await expectStatus(savePreview(scoped.cookie, collection, { groupIds: [visitors], items: items(foreign) }), 409)
    }
    await expectStatus(savePreview(scoped.cookie, collection, { groupIds: [visitors], items: [...items(), items()[0]!] }), 400)
    await expectStatus(savePreview(scoped.cookie, collection, { groupIds: [newId()], items: [] }), 409)

    const revision = await collectionRevision(staff.cookie, collection)
    const saved = await json(await savePreview(scoped.cookie, collection, { groupIds: [visitors], items: items() }, revision))
    const selections = (await json(await read(staff.cookie))).selected
    expect(selections).toContainEqual(expect.objectContaining({ kind: 'practice_set', id: shown.slug }))
    expect(selections).toContainEqual(expect.objectContaining({ kind: 'module', id: moduleId }))
    expect(selections).not.toContainEqual(expect.objectContaining({ kind: 'exam', id: withheldExam }))
    expect(saved.collection).toMatchObject({ id: collection, revision: revision + 1 })
    expect(saved.preview.groupIds).toEqual([visitors])
    expect(new Set(saved.preview.items)).toEqual(new Set(items()))
    // A stale revision changes nothing.
    await expectStatus(savePreview(scoped.cookie, collection, { groupIds: [], items: [] }, revision), 409)

    const [{ detail }] = (await auditEvents(staff.cookie)).filter(event => event.action === 'collection.preview_updated') as
      Extract<AuditEvent, { action: 'collection.preview_updated' }>[]
    expect(detail.addedGroupIds).toEqual([visitors])
    expect(detail.removedGroupIds).toEqual([])
    expect(new Set(detail.addedItems)).toEqual(new Set(items()))
    expect(detail.removedItems).toEqual([])

    // Removing an item and the group records what went; a manager who cannot see a preview group cannot change it.
    const narrowed = items().slice(1)
    await expectStatus(savePreview(staff.cookie, collection, { groupIds: [visitors], items: narrowed }), 200)
    const removal = (await auditEvents(staff.cookie)).find(event => event.action === 'collection.preview_updated') as Extract<AuditEvent, { action: 'collection.preview_updated' }>
    expect(removal.detail).toEqual({ addedGroupIds: [], removedGroupIds: [], addedItems: [], removedItems: [items()[0]] })
    const blind = await signedIn('preview-blind-manager', { role: 'manager', management: ['content.read', 'content.write', 'content.audience.write'] })
    expect((await json(await read(blind.cookie))).preview.groupIds).toBeNull()
    await expectStatus(savePreview(blind.cookie, collection, { groupIds: [visitors], items: items() }), 409)
  })

  it('shows a preview member only the preview items, as the audience reads them', async () => {
    const fixture = await previewFixture()
    const { visitor, member, outsider, cited, shown, withheld, shownExam, withheldExam, learningId, hiddenLearning, moduleId, lectureId, lecturePath, hiddenLecturePath, term } = fixture
    await fixture.preview()

    const everything = await reach(fixture, member.cookie)
    expect(everything).toMatchObject({
      sets: [cited.slug, shown.slug, withheld.slug].sort(), exams: [shownExam, withheldExam].sort(), paidSets: [], paidExams: [],
      learnings: [learningId, hiddenLearning].sort(), found: [`Shown question ${term}`, `Withheld question ${term}`],
    })
    expect(everything.overview.modules).toHaveLength(2)
    expect(everything.overview.paid).toBeNull()

    const previewed = await reach(fixture, visitor.cookie)
    expect(previewed).toMatchObject({ sets: [shown.slug], exams: [shownExam], learnings: [learningId], found: [`Shown question ${term}`] })
    expect(previewed.overview.modules.map((module: { id: string }) => module.id)).toEqual([moduleId])
    expect(previewed.overview.lectures.map((lecture: { id: string }) => lecture.id)).toEqual([lectureId])
    expect((await json(await call(lecturePath, { cookie: visitor.cookie }))).lecture.id).toBe(lectureId)
    // The rest of the collection is listed as paid content with the collection's note, and never opens, also by id.
    expect(previewed.paidSets).toEqual([[cited.slug, paidNote], [withheld.slug, paidNote]].sort())
    expect(previewed.paidExams).toEqual([[withheldExam, paidNote]])
    expect(previewed.overview.paid).toMatchObject({
      note: paidNote, modules: [expect.objectContaining({ id: fixture.hiddenModule })], lectures: [expect.objectContaining({ id: fixture.hiddenLecture })],
    })
    await expectStatus(call(hiddenLecturePath, { cookie: visitor.cookie }), 404)
    await expectStatus(call(`${api}/learning/learnings/${hiddenLearning}`, { cookie: visitor.cookie }), 404)
    expect(await json(await call(`${api}/practice/attempts/${newId()}`,
      { cookie: visitor.cookie, method: 'PUT', body: { slug: withheld.slug, version: 1 } }), 404)).toEqual({ error: 'attempt_not_found' })

    expect(await reach(fixture, outsider.cookie)).toMatchObject({ sets: [], exams: [], paidSets: [], paidExams: [], learnings: [], overview: 404, found: [] })
    await expectStatus(call(lecturePath, { cookie: outsider.cookie }), 404)
  })

  it('lists announced lectures as coming soon where their module shows, free or paid, and never opens them', async () => {
    const fixture = await previewFixture()
    const { visitor, member, outsider, learningId, moduleId, hiddenModule, lectureDetails, author: staffAuthor } = fixture
    await fixture.preview()
    const draft = async (title: string, module: string, announced?: boolean) => {
      const id = newId()
      await expectStatus(staffAuthor(`/lectures/${id}`, 'PUT',
        { ...lectureDetails, title, practice: null, moduleId: module, revision: null, ...announced === undefined ? {} : { announced } }), 200)
      return id
    }
    const unpublishedModule = newId()
    await expectStatus(staffAuthor(`/modules/${unpublishedModule}`, 'PUT', { learningId, title: 'Draft topic', description: '', revision: null }), 200)
    const soon = await draft('Soon in the preview', moduleId, true)
    const later = await draft('Soon in paid content', hiddenModule, true)
    await draft('Not announced', moduleId, false)
    await draft('Never said', moduleId)
    await draft('In a draft module', unpublishedModule, true)

    const upcoming = async (cookie: string) => ((await reach(fixture, cookie)).overview.upcoming as { id: string; title: string; moduleId: string }[])
      .map(({ id, title, moduleId: module }) => ({ id, title, module })).sort((a, b) => a.id.localeCompare(b.id))
    const both = [{ id: soon, title: 'Soon in the preview', module: moduleId }, { id: later, title: 'Soon in paid content', module: hiddenModule }]
      .sort((a, b) => a.id.localeCompare(b.id))
    expect(await upcoming(member.cookie)).toEqual(both)
    expect(await upcoming(visitor.cookie)).toEqual(both)
    expect((await reach(fixture, outsider.cookie)).overview).toBe(404)
    await expectStatus(call(`${fixture.learningPath}/lectures/${soon}`, { cookie: member.cookie }), 404)

    // A save of the details without the flag stops listing it.
    await expectStatus(staffAuthor(`/lectures/${soon}`, 'PUT', { ...lectureDetails, title: 'Soon in the preview', practice: null, revision: 0 }), 200)
    expect((await upcoming(member.cookie)).map(entry => entry.id)).toEqual([later])
  })

  it('treats a preview lecture’s sources outside the preview as unavailable', async () => {
    const fixture = await previewFixture()
    const { visitor, member, cited, materialId, lecturePath, learningPath, lectureId, items } = fixture
    await fixture.preview()
    const lecture = async (cookie: string) => (await json(await call(lecturePath, { cookie }))).lecture
    const overview = async (cookie: string) => (await json(await call(learningPath, { cookie }))).learning
    const checkpoint = (cookie: string) => call(`${api}/practice/attempts/${newId()}`,
      { cookie, method: 'PUT', body: { slug: cited.slug, version: 1, lectureId } })

    const full = await lecture(member.cookie)
    expect((await overview(member.cookie)).sections).toHaveLength(2)
    expect(full.practice).toMatchObject({ slug: cited.slug })

    // The material and the practice set are not in the preview: the lecture is taught without them.
    const partial = await lecture(visitor.cookie)
    expect(partial).toMatchObject({ practice: null })
    expect(partial.lesson).toEqual(full.lesson)
    const partialOverview = await overview(visitor.cookie)
    expect(partialOverview.sections).toEqual([])
    expect(partialOverview.lectures[0]).toMatchObject({ id: lectureId })
    await expectStatus(checkpoint(visitor.cookie), 404)

    await fixture.preview(items({ kind: 'material', id: materialId }, { kind: 'practice_set', id: cited.slug }))
    const opened = await lecture(visitor.cookie)
    expect(opened.practice).toEqual(full.practice)
    expect((await overview(visitor.cookie)).sections).toHaveLength(2)
    expect((await json(await checkpoint(visitor.cookie))).attempt).toMatchObject({ checkpoint: true, lecture: { id: lectureId } })
  })

  it('lets a preview member practise the preview’s sets and exams, while it lasts', async () => {
    const fixture = await previewFixture()
    const { staff, collection, visitor, visitors, shown, withheld, shownExam, withheldExam, items } = fixture
    await fixture.preview()

    const { path, attempt } = await startAttempt(visitor.cookie, { slug: shown.slug, version: 1 })
    const answered = await json(await command(visitor.cookie, path, attempt.revision,
      { type: 'answer', questionId: shown.questions[0]!.id, response: choose('B') }))
    expect(answered.attempt).toMatchObject({ answered: 1, correct: 1 })
    const examStart = (id: string) => call(`${api}/exams/${id}/attempts/${newId()}`, { cookie: visitor.cookie, method: 'PUT', body: { revision: 0 } })
    const examAttempt = (await json(await examStart(shownExam))).attempt
    expect(examAttempt).toMatchObject({ mode: 'exam', questionCount: 1 })
    expect(await json(await examStart(withheldExam), 409)).toEqual({ error: 'exam_changed' })
    expect(await json(await call(`${api}/practice/attempts/${newId()}`,
      { cookie: visitor.cookie, method: 'PUT', body: { slug: withheld.slug, version: 1 } }), 404)).toEqual({ error: 'attempt_not_found' })

    const open = async () => Object.fromEntries((await json(await call(`${api}/practice/attempts`, { cookie: visitor.cookie }))).attempts
      .map((entry: { id: string; canOpen: boolean }) => [entry.id, entry.canOpen]))
    expect(await open()).toEqual({ [attempt.id]: true, [examAttempt.id]: true })

    // Removing an item from the preview ends access to it, and to the attempts made at it, but keeps the records.
    await fixture.preview(items().filter(item => item.kind !== 'practice_set'))
    expect(await open()).toEqual({ [attempt.id]: false, [examAttempt.id]: true })
    await expectStatus(call(path, { cookie: visitor.cookie }), 404)
    await expectStatus(command(visitor.cookie, path, answered.attempt.revision, { type: 'move', position: 0 }), 404)
    expect((await reach(fixture, visitor.cookie)).sets).toEqual([])

    // So does archiving or unpublishing the collection, or leaving the group.
    await fixture.preview()
    const visible = async () => (await reach(fixture, visitor.cookie)).exams
    expect(await visible()).toEqual([shownExam])
    await expectStatus(manage(staff.cookie, `/collections/${collection}`, 'PATCH', { action: 'archive', revision: await collectionRevision(staff.cookie, collection) }), 200)
    expect(await visible()).toEqual([])
    await expectStatus(manage(staff.cookie, `/collections/${collection}`, 'PATCH', { action: 'publish', revision: await collectionRevision(staff.cookie, collection) }), 200)
    expect(await visible()).toEqual([shownExam])
    await sql('UPDATE collections SET published_at = NULL WHERE id = ?', collection)
    expect(await visible()).toEqual([])
    await sql('UPDATE collections SET published_at = 0 WHERE id = ?', collection)
    expect(await visible()).toEqual([shownExam])
    await sql('DELETE FROM group_members WHERE group_id = ? AND user_id = ?', visitors, visitor.id)
    expect(await reach(fixture, visitor.cookie)).toMatchObject({ sets: [], exams: [], paidSets: [], paidExams: [], learnings: [], overview: 404 })
  })

  it('leaves the tutors to the audience', async () => {
    const fixture = await previewFixture()
    const { visitor, cited, learningId, term, items } = fixture
    await fixture.preview(items({ kind: 'practice_set', id: cited.slug }))

    // The Practice Tutor: the visitor answered a question of a preview set, which only the audience may ask about.
    const { path, attempt } = await startAttempt(visitor.cookie, { slug: fixture.shown.slug, version: 1 })
    await json(await command(visitor.cookie, path, attempt.revision, { type: 'answer', questionId: fixture.shown.questions[0]!.id, response: choose('B') }))
    const calls = modelProvider.calls.length
    await expectStatus(explainPractice(visitor.cookie, path, fixture.shown.questions[0]!.id), 404)
    // The Learning tutor reaches a learning through its audience alone: the learning the preview shows is no place to ask.
    const chat = newId()
    expect(await json(await askTutor(visitor.cookie, { kind: 'learning', question: 'Explain the method', place: { learningId } }, chat), 404)).toEqual({ error: 'not_found' })
    await expectStatus(call(conversationPath(chat), { cookie: visitor.cookie }), 404)
    expect(modelProvider.calls).toHaveLength(calls)
    // The Search tutor finds the preview's questions for the audience only.
    const searchTutor = async (cookie: string) => {
      await expectStatus(explainSearch(cookie, { question: term }), 200)
      return requestText(modelProvider.lastChat().body)
    }
    expect(await searchTutor(fixture.member.cookie)).toContain(`Shown question ${term}`)
    expect(await searchTutor(visitor.cookie)).not.toContain(`Shown question ${term}`)
  })

  it('loses items with their content, and groups with the group', async () => {
    const fixture = await previewFixture()
    const { staff, collection, visitors, hiddenModule, hiddenLecture, hiddenLearning, otherModule, author: staffAuthor, items } = fixture
    const extra = await group(unique('More demo learners'))
    await fixture.preview(items({ kind: 'module', id: hiddenModule }, { kind: 'module', id: otherModule }), [visitors, extra])
    const rows = () => count('SELECT COUNT(*) AS count FROM collection_preview_items WHERE collection_id = ?', collection)
    expect(await rows()).toBe(5)

    // A module goes once nothing is published in it, and its preview item with it.
    await expectStatus(staffAuthor(`/lectures/${hiddenLecture}`, 'PATCH', { action: 'withdraw', revision: 1 }), 200)
    await expectStatus(staffAuthor(`/modules/${hiddenModule}`, 'PATCH', { action: 'withdraw', revision: 0 }), 200)
    await expectStatus(staffAuthor(`/modules/${hiddenModule}`, 'DELETE'), 204)
    expect(await rows()).toBe(4)
    // Deleting a learning takes its modules' items.
    await expectStatus(staffAuthor(`/learnings/${hiddenLearning}`, 'PATCH', { action: 'withdraw', revision: 0 }), 200)
    await expectStatus(staffAuthor(`/learnings/${hiddenLearning}`, 'DELETE'), 204)
    expect(await rows()).toBe(3)

    await expectStatus(manage(staff.cookie, `/groups/${extra}`, 'DELETE'), 204)
    expect((await json(await manage(staff.cookie, `/collections/${collection}/preview`))).preview.groupIds).toEqual([visitors])
    expect(await env.DB.prepare('SELECT COUNT(*) AS count FROM collection_preview_groups WHERE group_id = ?').bind(extra).first('count')).toBe(0)
  })
})
