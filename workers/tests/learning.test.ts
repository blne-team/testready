import { addOwnMaterial, saveMaterial } from './helpers/materials'
import { firstPage, sampleLesson, lessonSave } from './helpers/lessons'
import { seedExampleSkills, seedModelProfile } from './helpers/ai'
import { env } from 'cloudflare:workers'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import { api, call, expectStatus, json, manage, openCitation } from './helpers/api'
import { historyTurns, systemPrompt, toolCall, toolResults, userInput } from './helpers/completion'
import {
  command, practiceSetSave, publishedPractice, signedIn, sql, grant, ids, choose, typed,
} from './helpers/fixtures'
import {
  author, draftLecture, learningFixture, scriptBoardDrawing, sourceText, prepareNarration,
} from './helpers/learning'
import { boardSizes, learnerLesson, learnerQuotaDefaults, lessonAnswerLimits, lessonPageText, newId, pageLimits, siteLimitDefaults, siteLimitRanges, boardObjectLimits, type ItemResponse } from '@testready/shared'
import { boardNotePrefix, defaultExplanation, modelProvider } from './helpers/model-provider'
import { askTutor, contentParts, conversationPath, conversationsPath, explainPractice, scriptTool, streamTutor, turnReply, tutorImage } from './helpers/tutor'
import { exportedRecords } from './helpers/export'


beforeAll(() => seedModelProfile('openai/gpt-4o', 'openrouter'))

describe('learnings, modules and lectures', () => {
  it('show learners only what is published, and only to the collection\'s audience', async () => {
    const { staff, reader, peer, admit, author: staffAuthor, learningId, moduleId, lectureId, learningPath, lecturePath } = await learningFixture()
    const read = (path: string, cookie = reader.cookie) => call(path, { cookie })
    const overview = async (cookie = reader.cookie) => (await json(await read(learningPath, cookie))).learning
    expect((await read(learningPath, (await signedIn('no-learning')).cookie)).status).toBe(403)
    expect((await read(learningPath)).status).toBe(404)
    expect((await json(await read(`${api}/learning`))).learnings).toEqual([])

    await expectStatus(staffAuthor(`/learnings/${learningId}`, 'PATCH', { action: 'publish', revision: 0 }), 200)
    expect(await json(await staffAuthor(`/learnings/${learningId}`, 'PATCH', { action: 'publish', revision: 0 }), 409)).toEqual({ error: 'management_conflict' })
    expect(await overview()).toMatchObject({ id: learningId, title: 'Foundations', owned: false, canEdit: false, modules: [], lectures: [], attempts: [] })
    // A learning lists the sections it cites without their text, which its reader reads with the material.
    expect((await overview()).sections.map((section: { locator: string }) => section.locator)).toEqual(['Page 2', 'Page 3'])
    expect((await overview()).materials).toEqual([])
    // A learning reaches only its collection's audience, who can read every material it cites.
    expect((await read(learningPath, peer.cookie)).status).toBe(404)
    await admit(staff)
    expect((await overview(staff.cookie)).canEdit).toBe(true)

    await expectStatus(staffAuthor(`/modules/${moduleId}`, 'PATCH', { action: 'publish', revision: 0 }), 200)
    expect(await overview()).toMatchObject({ modules: [expect.objectContaining({ id: moduleId, description: 'The winding topic.' })], lectures: [] })
    expect((await read(lecturePath)).status).toBe(404)
    await prepareNarration(staffAuthor, lectureId)
    await expectStatus(staffAuthor(`/lectures/${lectureId}`, 'PATCH', { action: 'publish', revision: 1 }), 200)
    expect(ids((await overview()).lectures)).toEqual([lectureId])
    expect((await read(lecturePath)).status).toBe(200)

    // A withdrawn module hides its lectures and the learners' boards on them; publishing it again restores them.
    const lectureBoard = `${learningPath}/boards/${newId()}`
    await expectStatus(call(lectureBoard, { cookie: reader.cookie, method: 'PUT', body: { lectureId } }), 200)
    await expectStatus(staffAuthor(`/modules/${moduleId}`, 'PATCH', { action: 'withdraw', revision: 0 }), 200)
    expect((await read(lecturePath)).status).toBe(404)
    expect((await read(`${lectureBoard}/items`)).status).toBe(404)
    expect((await call(`${lectureBoard}/items`, { cookie: reader.cookie, method: 'PUT', body: { revision: 0, put: [], remove: [] } })).status).toBe(404)
    expect((await call(`${learningPath}/boards/${newId()}`, { cookie: reader.cookie, method: 'PUT', body: { lectureId } })).status).toBe(404)
    expect(await overview()).toMatchObject({ modules: [], lectures: [] })
    await expectStatus(staffAuthor(`/modules/${moduleId}`, 'PATCH', { action: 'publish', revision: 0 }), 200)
    expect((await read(lecturePath)).status).toBe(200)
    expect(await json(await read(`${lectureBoard}/items`))).toEqual({ content: { revision: 0, items: [], nextCursor: null } })
    await expectStatus(staffAuthor(`/lectures/${lectureId}`, 'PATCH', { action: 'withdraw', revision: 1 }), 200)
    expect((await read(lecturePath)).status).toBe(404)
    expect(await json(await read(`${api}/learning`))).toMatchObject({ learnings: [expect.objectContaining({ id: learningId, owned: false })], collections: [] })
  })

  it('show a lecture with its materials and checkpoint, and keep each learner\'s place in its lesson', async () => {
    const fixture = await learningFixture()
    const { reader, peer, lecturePath, lectureId, learningId, moduleId, learningPath, practice, lesson, author: staffAuthor } = fixture
    await fixture.publishAll()
    await fixture.admit(peer)
    // The learner's place in the lesson, as the lecture read answers it: their step and their answers to its question stops.
    const lecturePage = async (cookie = reader.cookie) => {
      const read = await json(await call(lecturePath, { cookie }))
      const { answers } = read.lesson
      return { ...read, position: read.step === null && !Object.keys(answers).length ? null : { step: read.step ?? 0, answers } }
    }
    // A lecture comes with its lesson's header and first page of pages, and with no board or place in the lesson until the
    // learner has one.
    const page = await lecturePage()
    expect(page.board).toBeNull()
    expect(page.position).toBeNull()
    const read = page.lecture
    const { pages, ...header } = learnerLesson(lesson)
    expect(read).toMatchObject({
      id: lectureId, learningId, moduleId, title: 'Study and practise', objectives: 'Explain the method.', lesson: header,
      revision: 1, practice: null,
    })
    expect(page.lesson).toMatchObject({ pages, nextCursor: null })
    // Learners get the lesson's questions without their keys: the Worker grades every answer.
    expect(JSON.stringify(page.lesson)).not.toMatch(/"correct"|"feedback"|"explanation"/)
    expect(read).not.toHaveProperty('learningTitle')
    expect(read).not.toHaveProperty('completed')
    await grant(reader.id, 'practice.view', 'practice.submit')
    expect((await lecturePage()).lecture.practice).toEqual({ slug: practice.slug, version: 1, title: 'Practice set' })

    const save = (revision: number, step: number) => call(`${lecturePath}/progress`, { cookie: reader.cookie, method: 'PUT', body: { revision, step } })
    const ask = (revision: number, response: ItemResponse, questionId = 'check', cookie = reader.cookie) =>
      call(`${lecturePath}/answers`, { cookie, method: 'POST', body: { revision, questionId, response } })
    const completed = async (cookie = reader.cookie) =>
      (await json(await call(learningPath, { cookie }))).learning.lectures.find((item: { id: string }) => item.id === lectureId).completed
    // The learner's answers to question stops are the answers of their lesson attempt at the revision.
    const recorded = () => env.DB.prepare(`SELECT a.mode, a.lesson_revision AS revision, i.question_id AS question, x.response, x.correct
      FROM attempt_answers x JOIN attempt_items i ON (i.user_id, i.attempt_id, i.position) = (x.user_id, x.attempt_id, x.position)
      JOIN attempts a ON (a.user_id, a.id) = (x.user_id, x.attempt_id) WHERE x.user_id = ? ORDER BY x.submission_order`)
      .bind(reader.id).all().then(result => result.results)
    // The sample lesson's three steps end with a question stop (`check`), which its last step asks.
    await expectStatus(save(1, 2), 204)
    expect((await lecturePage()).position).toEqual({ step: 2, answers: {} })
    expect(await completed()).toBe(false)
    // A step past the end or past the unanswered question stop, a step below 0, and a body that claims answers are refused.
    for (const body of [{ revision: 1, step: 4 }, { revision: 1, step: -1 }, { revision: 1 }, { revision: 1, step: 3, answered: ['check'] }]) {
      expect(await json(await call(`${lecturePath}/progress`, { cookie: reader.cookie, method: 'PUT', body }), 400)).toEqual({ error: 'invalid_request' })
    }
    // The last step with its question unanswered does not complete the lecture.
    await expectStatus(save(1, 3), 204)
    expect(await completed()).toBe(false)

    // A wrong answer is graded by the Worker, recorded and answered with the author's feedback; the stop stays unanswered.
    expect(await json(await ask(1, choose('B')))).toEqual({ answer: { response: choose('B'), correct: false, feedback: ['The secondary feeds the load.'] } })
    expect((await lecturePage()).position).toEqual({ step: 3, answers: {} })
    // Repeating an answer changes nothing; answers that are no answer to the question, or to no question it asks, are refused.
    expect((await json(await ask(1, choose('B')))).answer.correct).toBe(false)
    for (const [response, question] of [[choose('Z'), 'check'], [choose('AB'), 'check'], [typed('primary'), 'check'], [choose('A'), 'title']] as const) {
      expect(await json(await ask(1, response, question), 400)).toEqual({ error: 'invalid_request' })
    }
    expect(await json(await ask(2, choose('A')), 409)).toEqual({ error: 'lecture_changed' })
    // The right answer answers the stop, which the lecture page then shows as answered, with its feedback and explanation.
    const right = { response: choose('A'), correct: true, feedback: ['Yes: the supply drives the primary.', 'The supply side is the primary.'] }
    expect(await json(await ask(1, choose('A')))).toEqual({ answer: right })
    expect(await recorded()).toEqual([
      { mode: 'lesson', revision: 1, question: 'check', response: JSON.stringify(choose('B')), correct: 0 },
      { mode: 'lesson', revision: 1, question: 'check', response: JSON.stringify(choose('A')), correct: 1 },
    ])
    expect((await lecturePage()).position).toEqual({ step: 3, answers: { check: right } })
    await expectStatus(save(1, 3), 204)
    expect(await completed()).toBe(true)
    // Going back keeps the lecture completed at this revision.
    await expectStatus(save(1, 1), 204)
    expect((await lecturePage()).position).toEqual({ step: 1, answers: { check: right } })
    expect(await completed()).toBe(true)
    expect(await json(await save(2, 1), 409)).toEqual({ error: 'lecture_changed' })
    // Each learner has their own place and answers.
    expect((await lecturePage(peer.cookie)).position).toBeNull()
    expect(await completed(peer.cookie)).toBe(false)

    // A new publication starts the lesson over: it adds a step after the question stop, which it now holds the learner at.
    const extended = sampleLesson({ id: 'secondary', region: 'figure', box: { x: 10, y: 40, width: 30, height: 10 }, kind: 'label', text: 'Secondary winding', color: 'ink' })
    expect((await json(await staffAuthor(`/lectures/${lectureId}/lesson`, 'PUT', lessonSave(1, extended)))).revision).toBe(2)
    await prepareNarration(staffAuthor, lectureId)
    await expectStatus(staffAuthor(`/lectures/${lectureId}`, 'PATCH', { action: 'publish', revision: 2 }), 200)
    expect(await lecturePage()).toMatchObject({ lecture: { revision: 2 }, position: null })
    expect(await completed()).toBe(false)
    expect(await json(await save(1, 1), 409)).toEqual({ error: 'lecture_changed' })
    await expectStatus(save(2, 4), 400)
    await expectStatus(save(2, 3), 204)
    expect(await completed()).toBe(false)
    expect((await json(await ask(2, choose('A')))).answer.correct).toBe(true)
    await expectStatus(save(2, 4), 204)
    expect((await lecturePage()).position).toEqual({ step: 4, answers: { check: right } })
    expect(await completed()).toBe(true)
  })

  it('record at most a set number of distinct answers to one question stop', async () => {
    const fixture = await learningFixture()
    await fixture.publishAll()
    const { reader, lecturePath } = fixture
    const ask = (text: string) => call(`${lecturePath}/answers`, { cookie: reader.cookie, method: 'POST', body: { revision: 1, questionId: 'check', response: choose(text) } })
    // The first answer starts the learner's lesson attempt; the stop then holds as many answers as it takes.
    expect((await json(await ask('B'))).answer.correct).toBe(false)
    await sql(`INSERT INTO attempt_answers (user_id, attempt_id, position, response, correct, answered_at)
      SELECT i.user_id, i.attempt_id, i.position, json_array(value), 0, 0 FROM attempt_items i, json_each(?2)
      WHERE i.user_id = ?1 AND i.question_id = 'check'`,
    reader.id, JSON.stringify(Array.from({ length: lessonAnswerLimits.perQuestion - 1 }, (_, index) => index)))
    expect(await json(await ask('A'), 409)).toEqual({ error: 'answer_limit' })
    // An answer already given still answers as it was graded, with no new record.
    expect((await json(await ask('B'))).answer.correct).toBe(false)
    expect(await env.DB.prepare('SELECT COUNT(*) AS count FROM attempt_answers WHERE user_id = ?').bind(reader.id).first('count'))
      .toBe(lessonAnswerLimits.perQuestion)
  })

  it('list a learning\'s materials without their sections, the sections its drafts cite, and sections and questions in pages', async () => {
    const { staff, practice, author: staffAuthor, learningId, materialId, sectionId, unlinkedSection, reference } = await learningFixture()
    const { workspace } = await json(await staffAuthor(`/learnings/${learningId}`))
    expect(workspace.materials).toEqual([{ id: materialId, revision: 0, title: 'Approved learner reference', edition: '2026', file: null }])
    // The learning cites both sections, its lecture the first: each is named once.
    expect(workspace.cited).toHaveLength(2)
    expect(workspace.cited).toEqual(expect.arrayContaining([{ ...reference, locator: 'Page 2' }, { ...reference, sectionId: unlinkedSection, locator: 'Page 3' }]))
    const sectionsOf = (id: string, revision = 0, cursor?: string) =>
      staffAuthor(`/learnings/${learningId}/materials/${id}/revisions/${revision}${cursor ? `/sections?cursor=${cursor}` : '/sections'}`)
    expect(await json(await sectionsOf(materialId))).toEqual({ sections: [{ id: sectionId, locator: 'Page 2' }, { id: unlinkedSection, locator: 'Page 3' }], nextCursor: null })
    // Only the published revision is listed.
    expect((await sectionsOf(materialId, 1)).status).toBe(404)

    // A material of more sections than a page lists them a page at a time, in order.
    const long = newId()
    const sections = Array.from({ length: pageLimits.materialSections + 1 }, (_, index) =>
      ({ id: newId(), locator: `Part ${index + 1}`, text: `Text ${index + 1}`, format: 'plain' as const }))
    await expectStatus(saveMaterial(staff.cookie, long, {
      collectionId: practice.collection, title: 'Long reference', edition: '', sourceUrl: '', practiceSetIds: [], file: null, sections,
    }, null), 200)
    await expectStatus(manage(staff.cookie, `/materials/${long}`, 'PATCH', { action: 'publish', revision: 0 }), 200)
    const first = await json(await sectionsOf(long))
    expect(first.sections).toHaveLength(pageLimits.materialSections)
    const second = await json(await sectionsOf(long, 0, first.nextCursor))
    expect([...first.sections, ...second.sections].map((section: { locator: string }) => section.locator)).toEqual(sections.map(section => section.locator))
    expect(second.nextCursor).toBeNull()

    // A release of more questions than a page lists them a page at a time, in order.
    const set = newId()
    const asked = Array.from({ length: pageLimits.releaseQuestions + 1 }, (_, index) =>
      ({ id: newId(), item: { ...practice.questions[0]!.item, prompt: `Question ${index + 1}` } }))
    await expectStatus(manage(staff.cookie, `/practice-sets/${set}`, 'PUT', practiceSetSave({ collectionId: practice.collection, title: 'Long set', questions: asked, revision: null })), 200)
    await expectStatus(manage(staff.cookie, `/practice-sets/${set}/publish`, 'POST', { revision: 0 }), 200)
    const questionsOf = (cursor?: string) => staffAuthor(`/learnings/${learningId}/questions?${new URLSearchParams({ slug: set, version: '1', ...cursor && { cursor } })}`)
    const page = await json(await questionsOf())
    expect(page.questions).toHaveLength(pageLimits.releaseQuestions)
    const rest = await json(await questionsOf(page.nextCursor))
    expect(rest).toEqual({ questions: [{ id: asked.at(-1)!.id, prompt: asked.at(-1)!.item.prompt }], nextCursor: null })
    expect([...page.questions, ...rest.questions].map((question: { id: string }) => question.id)).toEqual(asked.map(question => question.id))
  })

  it('link a lecture checkpoint to questions of a practice set in the learning\'s collection', async () => {
    const { staff, practice, author: staffAuthor, learningId, moduleId, lectureId, lectureDetails, lesson } = await learningFixture()
    const { workspace } = await json(await staffAuthor(`/learnings/${learningId}`))
    expect(workspace).toMatchObject({
      can: { edit: true, publish: true, previewGuide: true },
      learning: { id: learningId, owned: false, title: 'Foundations', revision: 0, publishedRevision: null, removable: true },
      modules: [{ id: moduleId, learningId, title: 'Topic', revision: 0, publishedRevision: null, removable: true }],
      lectures: [{ id: lectureId, learningId, moduleId, title: 'Study and practise', revision: 1, publishedRevision: null, removable: true }], guide: null,
    })
    expect(workspace.banks).toEqual([{ slug: practice.slug, version: 1, title: 'Practice set' }])
    const set = new URLSearchParams({ slug: practice.slug, version: '1' })
    expect((await json(await staffAuthor(`/learnings/${learningId}/questions?${set}`))).questions)
      .toEqual(practice.questions.map(({ id, item }) => ({ id, prompt: item.prompt })))
    expect(await draftLecture(staffAuthor, lectureId))
      .toMatchObject({ practice: { slug: practice.slug, version: 1, questionIds: [practice.questions[0]!.id] }, lesson })

    // A checkpoint must use questions of a release of a practice set in the learning's own collection.
    const other = await publishedPractice(staff.cookie, practice.questions, { title: 'Elsewhere' })
    for (const checkpoint of [
      { slug: practice.slug, version: 1, questionIds: [newId()] },
      { slug: practice.slug, version: 2, questionIds: [practice.questions[0]!.id] },
      { slug: other.slug, version: 1, questionIds: [practice.questions[0]!.id] },
    ]) {
      expect(await json(await staffAuthor(`/lectures/${lectureId}`, 'PUT', { ...lectureDetails, revision: 1, practice: checkpoint }), 409))
        .toEqual({ error: 'learning_sources_changed' })
    }
    expect((await json(await staffAuthor(`/lectures/${lectureId}`, 'PUT', { ...lectureDetails, revision: 1, practice: null }))).lecture.revision).toBe(2)
    // A save keeps the lesson, which only the lesson route changes.
    expect((await draftLecture(staffAuthor, lectureId)).lesson).toEqual(lesson)
  })
})

describe('learning conversations', () => {
  async function conversationFixture() {
    const fixture = await learningFixture()
    await fixture.publishAll()
    return fixture
  }

  it('need the explain grant, leave none behind when the first question fails, and take their title from it', async () => {
    const { reader, learningId } = await conversationFixture()
    const place = { learningId }
    const first = newId()
    expect((await askTutor((await signedIn('no-explain', { permissions: ['learning.view'] })).cookie, { kind: 'learning', question: 'Question', place }, first)).status).toBe(403)
    modelProvider.script(request => userInput(request).question === 'Fails before a reply' ? new Response(null, { status: 503 }) : undefined)
    expect((await askTutor(reader.cookie, { kind: 'learning', question: 'Fails before a reply', place }, first)).status).toBe(502)
    expect((await call(conversationPath(first), { cookie: reader.cookie })).status).toBe(404)
    expect((await askTutor(reader.cookie, { kind: 'learning', question: 'No place', previous: 1 }, first)).status).toBe(404)
    // The first line of the first question names the conversation.
    const created = await json(await askTutor(reader.cookie, { kind: 'learning', question: 'Ratios in the first study session\nwith a second line', place }, first))
    expect(created.conversation).toMatchObject({
      title: 'Ratios in the first study session', place: { kind: 'learning', learningId, lectureId: null, boardId: null },
    })
    const history = await json(await call(conversationPath(first), { cookie: reader.cookie }))
    expect(history.turns.map((turn: { question: string }) => turn.question)).toEqual(['Ratios in the first study session\nwith a second line'])
  })

  it('are listed where they belong and appear on the learning home', async () => {
    const { staff, reader, peer, learningId, lectureId, author: staffAuthor } = await conversationFixture()
    const lectureChat = newId()
    const recent = async (cookie: string) => (await json(await call(`${conversationsPath}/recent?kind=learning`, { cookie }))).conversations
      .map(({ context }: { context: { learning: string; lecture: string | null; board: string | null } }) => [context.learning, context.lecture ?? context.board])
    expect(await recent(reader.cookie)).toEqual([])
    // A first question uses every source the conversation can use.
    const created = await json(await askTutor(reader.cookie, { kind: 'learning', question: 'Explain the winding method', place: { learningId, lectureId } }, lectureChat))
    expect(created.conversation).toMatchObject({ place: { kind: 'learning', learningId, lectureId, boardId: null }, title: 'Explain the winding method' })
    expect(created.turn.reply.citations[0].locator).toBe('Page 2')
    // A lecture chat's citation opens within the lecture, while the learner can read it.
    const lectureCitation = created.turn.reply.citations[0].source
    expect(lectureCitation).toMatchObject({ revision: 0, place: { kind: 'learning', learningId, lectureId } })
    expect((await json(await openCitation(reader.cookie, lectureCitation))).section.locator).toBe('Page 2')
    const learningChat = newId()
    await json(await askTutor(reader.cookie, { kind: 'learning', question: 'What does this learning cover?', place: { learningId } }, learningChat))
    expect(await recent(reader.cookie)).toEqual([['Foundations', null], ['Foundations', 'Study and practise']])
    expect(await recent(peer.cookie)).toEqual([])
    expect(await recent(staff.cookie)).toEqual([])

    // Each place lists its own conversations: the learning those about the whole learning, a lecture its own.
    const list = (query: string) => call(`${conversationsPath}?kind=learning&learningId=${learningId}${query}`, { cookie: reader.cookie })
    const listed = async (query: string) => (await json(await list(query))).conversations.map((conversation: { id: string }) => conversation.id)
    expect(await listed('')).toEqual([learningChat])
    expect(await listed(`&lectureId=${lectureId}`)).toEqual([lectureChat])
    // A board that is not the learner's is no place to list.
    expect((await list(`&boardId=${lectureId}`)).status).toBe(404)
    await expectStatus(list(`&lectureId=${lectureId}&boardId=${lectureId}`), 400)

    await expectStatus(staffAuthor(`/lectures/${lectureId}`, 'PATCH', { action: 'withdraw', revision: 1 }), 200)
    expect(await recent(reader.cookie)).toEqual([['Foundations', null]])
    // A withdrawn lecture's citations no longer open; the learning's own still do.
    expect((await openCitation(reader.cookie, lectureCitation)).status).toBe(404)
    await expectStatus(openCitation(reader.cookie, { ...lectureCitation, place: { kind: 'learning', learningId, lectureId: null } }), 200)
  })

  it('ground replies in the sources the reader can access', async () => {
    await seedExampleSkills()
    const fixture = await conversationFixture()
    const { reader, peer, learningId } = fixture
    const chat = newId()
    const reply = (await json(await askTutor(reader.cookie, { kind: 'learning', question: 'Key concepts', place: { learningId } }, chat))).turn.reply
    expect(reply.citations[0].locator).toBe('Page 2')
    expect(reply.citations[0].source).toMatchObject({ revision: 0, place: { kind: 'learning', learningId, lectureId: null } })
    expect((await json(await openCitation(reader.cookie, reply.citations[0].source))).section).toMatchObject({ locator: 'Page 2', text: expect.any(String), own: false })
    expect((await openCitation(peer.cookie, reply.citations[0].source)).status).toBe(404)
    const { body } = modelProvider.lastChat()
    expect(systemPrompt(body)).toMatch(/- study-review: /)
    expect(systemPrompt(body)).toMatch(/studies the learning in the context/)
    expect(userInput(body)).toMatchObject({ learning: 'Foundations', description: 'Winding methods for the exam.' })
    expect(JSON.stringify(body.messages)).toMatch(/guidedsourcexyz/)
    expect(JSON.stringify(body.messages)).not.toMatch(/My private notes/)
    expect((await askTutor(peer.cookie, { kind: 'learning', question: 'Key concepts', previous: 1 }, chat)).status).toBe(404)
  })

  it('teach a lecture conversation from the lesson, with the learner\'s board on it to draw on', async () => {
    const { reader, learningId, lectureId } = await conversationFixture()
    const chat = newId()
    await json(await askTutor(reader.cookie, { kind: 'learning', question: 'What does the lesson show?', place: { learningId, lectureId } }, chat))
    const { body } = modelProvider.lastChat()
    expect(systemPrompt(body)).toMatch(/studies the published lesson in the context/)
    expect(userInput(body)).toMatchObject({ lecture: 'Study and practise', objectives: 'Explain the method.' })
    // The lesson reads in the order its steps build it, its narration with what each step adds.
    expect(userInput(body).lessonPage).toBe(lessonPageText(firstPage(sampleLesson()), 3))
    expect(body.tools!.map(tool => tool.function.name)).toEqual(expect.arrayContaining(['add_items', 'teach_page']))
  })

  it('read a long lesson a page of pages at a time, and give the tutor only what the learner\'s place in it needs', async () => {
    const { reader, learningId, lectureId, lecturePath, author: staffAuthor } = await conversationFixture()
    // A lesson of more pages than one read holds: the sample page, then pages of one heading and one step each.
    const sample = sampleLesson()
    const later = Array.from({ length: pageLimits.lessonPages }, (_, index) => ({
      id: `later${index}`, regions: [{ id: `notes${index}`, kind: 'flow' as const, box: { x: 0, y: 0, width: 100, height: 100 } }],
      objects: [{ id: `heading${index}`, region: `notes${index}`, kind: 'heading' as const, text: `Heading ${index}` }],
      steps: [{ id: `step${index}`, say: `Page ${index} says`, ops: [{ op: 'add' as const, id: `heading${index}` }] }],
    }))
    const lesson = { ...sample, pages: [firstPage(sample), ...later] }
    expect((await json(await staffAuthor(`/lectures/${lectureId}/lesson`, 'PUT', lessonSave(1, lesson)))).revision).toBe(2)
    await prepareNarration(staffAuthor, lectureId)
    await expectStatus(staffAuthor(`/lectures/${lectureId}`, 'PATCH', { action: 'publish', revision: 2 }), 200)

    const read = await json(await call(lecturePath, { cookie: reader.cookie }))
    const { pages } = learnerLesson(lesson)
    expect(read.lesson.pages).toEqual(pages.slice(0, pageLimits.lessonPages))
    expect(read.lesson.revision).toBe(2)
    const rest = await json(await call(`${lecturePath}/lesson?cursor=${read.lesson.nextCursor}`, { cookie: reader.cookie }))
    expect(rest).toMatchObject({ revision: 2, pages: pages.slice(pageLimits.lessonPages), answers: {}, nextCursor: null })
    await expectStatus(call(`${lecturePath}/lesson`, { cookie: reader.cookie }), 400)

    // Past the question stop, on the second page, the tutor reads that page and the objects on the board, nothing more.
    expect((await json(await call(`${lecturePath}/answers`, { cookie: reader.cookie, method: 'POST', body: { revision: 2, questionId: 'check', response: choose('A') } }))).answer.correct).toBe(true)
    const box = { x: 0, y: 0, width: 600, height: 80 }
    const onBoard = ['title', 'primary', 'check', 'heading0'].map(id => ({ id, box }))
    const ask = (boxes: typeof onBoard) => askTutor(reader.cookie, {
      kind: 'learning', question: 'What does this page add?', place: { learningId, lectureId }, board: { lesson: { revision: 2, step: 4, boxes }, pageSpots: [], selection: [] },
    })
    await expectStatus(ask(onBoard.slice(1)), 400)
    await turnReply(ask(onBoard))
    const input = userInput(modelProvider.lastChat().body)
    expect(input.lessonPage).toBe(lessonPageText(later[0]!, 1))
    expect(input.lessonSteps).toEqual({ reachable: lesson.pages.flatMap(page => page.steps).length, total: lesson.pages.flatMap(page => page.steps).length })
    expect(input.boardState.lessonObjects.map((object: { id: string }) => object.id)).toEqual(['title', 'primary', 'check', 'heading0'])
    expect(JSON.stringify(modelProvider.lastChat().body)).not.toMatch(/Heading 1\b|Page 1 says/)
  })

  it('follow the learning\'s published teaching guide and start a fresh context when it changes', async () => {
    const { staff, reader, lectureId, learningId, author: staffAuthor } = await conversationFixture()
    const guide = (method: string, body: object) => staffAuthor(`/learnings/${learningId}/guide`, method, body)
    // Staff try a draft guide with the tutor as it teaches the learning; a learner may not.
    const trial = { question: 'How should I approach the problem?', locale: 'en', guide: { learningId, instructions: 'Trial guide only.' } }
    expect((await json(await call(`${api}/tutor/trials`, { cookie: staff.cookie, method: 'POST', body: trial }))).explanation).toBe(defaultExplanation)
    expect(systemPrompt(modelProvider.lastChat().body)).toMatch(/Trial guide only\.[\s\S]*<\/teaching_guide>/)
    expect(systemPrompt(modelProvider.lastChat().body)).toMatch(/studies the learning in the context/)
    expect(userInput(modelProvider.lastChat().body)).toMatchObject({ learning: 'Foundations' })
    expect((await call(`${api}/tutor/trials`, { cookie: reader.cookie, method: 'POST', body: trial })).status).toBe(404)
    expect((await call(`${api}/tutor/trials`, { cookie: staff.cookie, method: 'POST', body: { question: 'Why?', locale: 'en' } })).status).toBe(400)
    expect((await json(await guide('PUT', { revision: null, instructions: 'Demonstrate the reviewed learning method.' }))).guide)
      .toEqual({ instructions: 'Demonstrate the reviewed learning method.', revision: 0, publishedRevision: null })
    expect((await json(await guide('PATCH', { revision: 0, action: 'publish' }))).guide.publishedRevision).toBe(0)
    await expectStatus(guide('PUT', { revision: 0, instructions: 'Unpublished guide.' }), 200)
    expect((await json(await staffAuthor(`/learnings/${learningId}`))).workspace.guide)
      .toEqual({ instructions: 'Unpublished guide.', revision: 1, publishedRevision: 0 })

    const chat = newId()
    await json(await askTutor(reader.cookie, { kind: 'learning', question: 'What should I study?', place: { learningId, lectureId } }, chat))
    const { body } = modelProvider.lastChat()
    expect(systemPrompt(body)).toMatch(/Demonstrate the reviewed learning method/)
    expect(systemPrompt(body)).not.toMatch(/Unpublished guide/)
    expect(userInput(body)).not.toHaveProperty('answer')

    await expectStatus(guide('PATCH', { revision: 1, action: 'publish' }), 200)
    expect((await json(await call(conversationPath(chat), { cookie: reader.cookie }))).turns[0].reply).toBeNull()
    await json(await askTutor(reader.cookie, { kind: 'learning', question: 'What should I study?', previous: 1 }, chat))
    expect(historyTurns(modelProvider.lastChat().body)).toEqual([])
    expect(systemPrompt(modelProvider.lastChat().body)).toMatch(/<teaching_guide>[^]*Unpublished guide[^]*<\/teaching_guide>/)
  })

  it('stream replies, and record a reply the learner disconnected from so a retry replays it', async () => {
    const { reader, learningId, lectureId } = await conversationFixture()
    const chat = newId()
    const place = { learningId, lectureId }
    const streamTurn = (id: string, question: string, submissionId: string) =>
      streamTutor(reader.cookie, { kind: 'learning', question, submissionId, place }, id)
    let release!: () => void
    const released = new Promise<void>(resolve => { release = resolve })
    modelProvider.script(async request => {
      const { question } = userInput(request)
      if (question !== 'Add two and two' && question !== 'Check the arithmetic') return undefined
      if (!toolResults(request.messages).size) return { content: 'Let me check.', tool_calls: [toolCall('math', 'calculate', { operation: 'add', left: 2, right: 2 })] }
      if (question === 'Check the arithmetic') await released
      return { content: 'It is 4.' }
    })

    // Text that preceded a tool call is withdrawn with a reset event before the answer streams.
    const streamed = await streamTurn(chat, 'Add two and two', newId())
    const events = (await streamed.text()).trim().split('\n\n').map(block => ({
      event: block.match(/^event: (.+)$/m)![1], data: JSON.parse(block.match(/^data: (.+)$/m)![1]!),
    }))
    expect(events.map(({ event }) => event)).toEqual(['text', 'reset', 'text', 'reply'])
    expect(events[2]!.data.delta).toBe('It is 4.')
    expect(events[3]!.data.turn.reply.explanation).toBe('It is 4.')
    expect(events[3]!.data.conversation.title).toBe('Add two and two')

    const other = newId()
    const submissionId = newId()
    const response = await streamTurn(other, 'Check the arithmetic', submissionId)
    expect(response.status).toBe(200)
    const stream = response.body!.getReader()
    await stream.read()
    await stream.cancel()
    release()
    // The run goes on without the learner and records its reply.
    const recorded: { turns: { reply: { explanation: string } }[] } = await vi.waitFor(async () => json(await call(conversationPath(other), { cookie: reader.cookie })))
    expect(recorded.turns[0]!.reply.explanation).toBe('It is 4.')
    const calls = modelProvider.calls.length
    const replayed = await json(await askTutor(reader.cookie, { kind: 'learning', question: 'Check the arithmetic', submissionId, place }, other))
    expect(replayed.turn).toEqual(recorded.turns[0])
    expect(replayed.conversation.title).toBe('Check the arithmetic')
    expect(modelProvider.calls).toHaveLength(calls)
  })

  it('returns the same first turn to a duplicate submission that was already in flight', async () => {
    const { reader, learningId, lectureId } = await conversationFixture()
    const id = newId()
    const question = 'Why does the winding method work?'
    const place = { learningId, lectureId }
    const submission = { submissionId: newId(), place }
    let saved: Awaited<ReturnType<typeof json>>
    modelProvider.duringNextInference(async () => { saved = await json(await askTutor(reader.cookie, { kind: 'learning', question, ...submission }, id)) })
    const duplicate = await askTutor(reader.cookie, { kind: 'learning', question, ...submission }, id)
    expect(saved.conversation).toMatchObject({ id, place: { lectureId }, title: question })
    const replayed = await json(duplicate)
    expect(replayed).toEqual({ ...saved, turn: { ...saved.turn, reply: expect.objectContaining({ explanation: saved.turn.reply.explanation }) } })
    // Both runs answer, each proposing a note on the lecture's board (the stand-in model does when it has the board tools).
    expect(modelProvider.calls.filter(entry => entry.body && userInput(entry.body).question === question)).toHaveLength(4)
    const changed = await askTutor(reader.cookie, { kind: 'learning', question, ...submission, board: { lesson: { revision: 1, step: 1, boxes: [{ id: 'title', box: { x: 0, y: 0, width: 600, height: 80 } }] }, pageSpots: [], selection: [] } }, id)
    expect(await json(changed, 409)).toEqual({ error: 'conversation_changed' })
    const turns = await env.DB.prepare('SELECT turn_index FROM tutor_turns WHERE conversation_id = ?').bind(id).all()
    expect(turns.results).toEqual([{ turn_index: 1 }])
  })

  it('refuse a conversation about a lecture or board outside the learning', async () => {
    const { reader, learningId, lectureId, staff, practice } = await conversationFixture()
    const other = newId()
    await expectStatus(author(staff.cookie, `/learnings/${other}`, 'PUT', { collectionId: practice.collection, title: 'Other', description: '', references: [], revision: null, owned: false }), 200)
    await expectStatus(author(staff.cookie, `/learnings/${other}`, 'PATCH', { action: 'publish', revision: 0 }), 200)
    expect((await askTutor(reader.cookie, { kind: 'learning', question: 'About that lecture', place: { learningId: other, lectureId } })).status).toBe(404)
    expect((await askTutor(reader.cookie, { kind: 'learning', question: 'Both', place: { learningId, lectureId, boardId: newId() } })).status).toBe(400)
  })

  it('withhold a reply whose source is withdrawn while the tutor answers', async () => {
    const { staff, reader, learningId, lectureId, learningPath, materialId } = await conversationFixture()
    const chat = newId()
    const { citations } = (await json(await askTutor(reader.cookie, { kind: 'learning', question: 'What should I study?', place: { learningId, lectureId } }, chat))).turn.reply
    modelProvider.script(async () => {
      await manage(staff.cookie, `/materials/${materialId}`, 'PATCH', { revision: 0, action: 'withdraw' })
      return undefined
    })
    expect((await askTutor(reader.cookie, { kind: 'learning', question: 'What should I study?', previous: 1 }, chat)).status).toBe(409)
    expect((await openCitation(reader.cookie, citations[0].source)).status).toBe(404)
    expect((await json(await call(learningPath, { cookie: reader.cookie }))).learning.sections).toEqual([])
  })

  it('let the practice tutor teach with the guide and sources of the lecture whose checkpoint holds the question', async () => {
    const { reader, practice, readers, materialId, learningId, lectureId, author: staffAuthor, lectureInput, reference } = await conversationFixture()
    const learner = await signedIn('alice', { permissions: ['learning.view', 'practice.view', 'practice.submit', 'practice.answers', 'practice.explain'] })
    await sql('INSERT INTO group_members (group_id, user_id) VALUES (?, ?)', readers, learner.id)
    await expectStatus(staffAuthor(`/learnings/${learningId}/guide`, 'PUT', { revision: null, instructions: 'Demonstrate the reviewed learning method.' }), 200)
    await expectStatus(staffAuthor(`/learnings/${learningId}/guide`, 'PATCH', { revision: 0, action: 'publish' }), 200)

    // A second learning checks the same question with its own guide.
    const second = { learning: newId(), module: newId(), lecture: newId() }
    await expectStatus(staffAuthor(`/learnings/${second.learning}`, 'PUT', { collectionId: practice.collection, title: 'Crash course', description: '', references: [reference], revision: null, owned: false }), 200)
    await expectStatus(staffAuthor(`/modules/${second.module}`, 'PUT', { learningId: second.learning, title: 'Week 1', description: '', revision: null }), 200)
    await json(await staffAuthor(`/lectures/${second.lecture}`, 'PUT', { ...lectureInput, learningId: second.learning, moduleId: second.module }))
    // Its lesson goes on past its question stop.
    const pastTheStop = { id: 'after', region: 'notes', kind: 'text', text: 'Pastthestopxyz', color: 'ink' } as const
    await expectStatus(staffAuthor(`/lectures/${second.lecture}/lesson`, 'PUT', lessonSave(0, sampleLesson(pastTheStop))), 200)
    await expectStatus(staffAuthor(`/learnings/${second.learning}/guide`, 'PUT', { revision: null, instructions: 'Coach with the crash-course method.' }), 200)
    await prepareNarration(staffAuthor, second.lecture)
    for (const [path, revision] of [[`/learnings/${second.learning}`, 0], [`/modules/${second.module}`, 0], [`/lectures/${second.lecture}`, 1], [`/learnings/${second.learning}/guide`, 0]] as const) {
      await expectStatus(staffAuthor(path, 'PATCH', { action: 'publish', revision }), 200)
    }

    const explain = async (lecture?: string) => {
      const path = `${api}/practice/attempts/${newId()}`
      await json(await call(path, { cookie: learner.cookie, method: 'PUT', body: { slug: practice.slug, version: 1, ...(lecture && { lectureId: lecture }) } }))
      await json(await command(learner.cookie, path, 0, { type: 'answer', questionId: practice.questions[0]!.id, response: choose('B') }))
      return turnReply(explainPractice(learner.cookie, path, practice.questions[0]!.id))
    }
    const reply = await explain()
    const citation = reply.citations[0]
    expect(citation.locator).toBe('Page 2')
    expect(citation.source).toMatchObject({ materialId, revision: 0, place: { kind: 'practice', questionId: practice.questions[0]!.id } })
    await expectStatus(openCitation(learner.cookie, citation.source), 200)
    // The attempt is the learner's own, and the learner may not open the material as a Search citation.
    expect((await openCitation(reader.cookie, citation.source)).status).toBe(404)
    expect((await openCitation(learner.cookie, { ...citation.source, place: { kind: 'search' } })).status).toBe(404)
    const { body } = modelProvider.lastChat()
    // Without an origin, the earliest lecture that checks the question teaches it.
    expect(systemPrompt(body)).toMatch(/Demonstrate the reviewed learning method/)
    const input = userInput(body)
    expect(input).toMatchObject({ correctAnswer: expect.any(String), learnerAnswer: '- B. Power', lesson: lessonPageText(firstPage(sampleLesson()), 3) })
    expect(input.studyMaterials[0].text).toBe(sourceText)
    expect(lectureId < second.lecture).toBe(true)

    await explain(second.lecture)
    expect(systemPrompt(modelProvider.lastChat().body)).toMatch(/Coach with the crash-course method/)
    // The tutor reads the lesson only as far as the learner has reached it: nothing past a stop they have not answered.
    expect(userInput(modelProvider.lastChat().body).lesson).toBe(lessonPageText(firstPage(sampleLesson(pastTheStop)), 3))
    expect(JSON.stringify(modelProvider.lastChat().body)).not.toMatch(/Pastthestopxyz/)
    const answerStop = { revision: 1, questionId: 'check', response: choose('A') }
    expect((await json(await call(`${api}/learning/learnings/${second.learning}/lectures/${second.lecture}/answers`, { cookie: learner.cookie, method: 'POST', body: answerStop }))).answer.correct).toBe(true)
    await explain(second.lecture)
    expect(userInput(modelProvider.lastChat().body).lesson).toMatch(/Pastthestopxyz$/)
  })
})

describe('learner boards and materials', () => {
  async function boardFixture() {
    const fixture = await learningFixture()
    await fixture.publishAll()
    const { reader, peer, learningPath } = fixture
    await grant(reader.id, 'learning.boards')
    await grant(peer.id, 'learning.boards')
    await fixture.admit(peer)
    const boardId = newId()
    const sourceId = newId()
    const my = (path: string, method?: string, body?: unknown) => call(path, { cookie: reader.cookie, method, body })
    // A new board comes back as the learning lists it.
    expect((await json(await my(`${learningPath}/boards/${boardId}`, 'PUT', { title: 'Ratios' }))).board)
      .toEqual({ id: boardId, title: 'Ratios', goal: '', detailsRevision: 0 })
    return {
      ...fixture, my, boardId, sourceId,
      /** Adds the reader's own material as the browser does: its title, then its sections in batches. */
      addMine: (material: ReturnType<typeof ownMaterial>, id = sourceId) => addOwnMaterial(reader.cookie, learningPath, id, material),
      note: (text: string) => ({ id: newId(), kind: 'note', box: { x: 40, y: -240, width: 260, height: 200 }, text, color: 'yellow' }),
      board: `${learningPath}/boards/${boardId}`,
      privateSource: `${learningPath}/materials/${sourceId}`,
      ownRead: `${api}/catalog/materials/${sourceId}/revisions/0`,
      chat: newId(),
    }
  }
  const privateText = 'Privateworkbookxyz describes the winding ratio.'
  /** A learner's own material as its add route takes it: sections with their ids, and no original. */
  const ownMaterial = (title: string, ...sections: [locator: string, text: string][]) =>
    ({ title, sections: sections.map(([locator, text]) => ({ id: newId(), locator, text, format: 'plain' as const })), file: null })

  it('keeps boards and materials private to their owner and revision-guarded', async () => {
    const { reader, peer, staff, my, board, boardId, privateSource, ownRead, note, learningPath, learningId, sourceId, addMine } = await boardFixture()
    expect((await json(await my(`${learningPath}/boards/${boardId}`, 'PUT', { title: 'Replayed' }))).board.title).toBe('Ratios')
    expect((await my(`${api}/learning/learnings/${newId()}/boards/${newId()}`, 'PUT', { title: 'Nowhere' })).status).toBe(404)
    expect((await call(`${learningPath}/boards/${newId()}`, { cookie: (await signedIn('no-boards', { permissions: ['learning.view'] })).cookie, method: 'PUT', body: { title: 'x' } })).status).toBe(403)
    const secondId = newId()
    const secondBoard = `${learningPath}/boards/${secondId}`
    await json(await my(`${learningPath}/boards/${secondId}`, 'PUT', { title: 'A second board' }))
    expect((await json(await my(board, 'PATCH', { title: 'Ratios', goal: 'Understand the direction of a ratio', detailsRevision: 0 }))).board)
      .toEqual({ id: boardId, title: 'Ratios', goal: 'Understand the direction of a ratio', detailsRevision: 1 })
    expect(await json(await my(board, 'PATCH', { title: 'Stale title', goal: 'Stale', detailsRevision: 0 }), 409)).toEqual({ error: 'details_changed' })
    const items = [note('A learner-owned note')]
    expect(await json(await my(`${board}/items`, 'PUT', { revision: 0, put: items, remove: [] }))).toEqual({ revision: 1 })
    expect((await my(`${board}/items`, 'PUT', { revision: 0, put: [], remove: [items[0]!.id] })).status).toBe(409)
    expect(await json(await my(board))).toEqual({
      details: { id: boardId, title: 'Ratios', goal: 'Understand the direction of a ratio', detailsRevision: 1, learningId, learningTitle: 'Foundations', lectureId: null, mistakes: false },
      content: { revision: 1, items, nextCursor: null },
    })
    expect((await json(await my(`${secondBoard}/items`))).content.items).toEqual([])
    const added = { id: sourceId, title: 'My workbook', file: null }
    const workbook = ownMaterial('My workbook', ['Page 1', privateText])
    expect((await json(await addMine(workbook))).material).toEqual(added)
    // A material added never changes.
    expect(await json(await my(privateSource, 'PUT', { title: 'Replayed', file: null }), 409)).toEqual({ error: 'material_save_changed' })
    // The one material route reads it, as it reads every material: an own material at its one revision, 0.
    expect(await json(await my(ownRead))).toEqual({
      material: { title: 'My workbook', file: null, id: sourceId, revision: 0, own: true, edition: '', sourceUrl: '', practiceSetIds: [] }, sections: workbook.sections, next: null,
    })
    expect((await my(`${api}/catalog/materials/${sourceId}/revisions/1`)).status).toBe(404)
    const overview = (await json(await my(learningPath))).learning
    expect(ids(overview.boards)).toEqual([secondId, boardId].sort().reverse())
    expect(overview.materials).toEqual([added])
    expect((await json(await call(learningPath, { cookie: peer.cookie }))).learning).toMatchObject({ boards: [], materials: [] })

    for (const path of [board, secondBoard, ownRead, `${ownRead}/file`]) expect((await call(path, { cookie: peer.cookie })).status).toBe(404)
    expect((await call(ownRead, { cookie: staff.cookie })).status).toBe(404)
    expect((await call(board, { cookie: staff.cookie })).status).toBe(404)
    expect((await call(`${board}/items`, { cookie: peer.cookie, method: 'PUT', body: { revision: 1, put: [], remove: [] } })).status).toBe(404)
    // The learner's own boards need `learning.boards`: without it, they are out of reach.
    await sql("DELETE FROM account_permissions WHERE user_id = ? AND permission = 'learning.boards'", reader.id)
    expect((await my(board)).status).toBe(404)
    expect((await my(`${board}/items`, 'PUT', { revision: 1, put: [], remove: [] })).status).toBe(404)
    expect((await my(board, 'PATCH', { title: 'Renamed', goal: '', detailsRevision: 1 })).status).toBe(403)
    expect((await my(ownRead)).status).toBe(404)
  })

  it('limit the boards a learner adds to one learning to their quota', async () => {
    const { reader, my, learningId, learningPath } = await boardFixture()
    const { boards } = learnerQuotaDefaults
    await env.DB.batch(Array.from({ length: boards - 1 }, () =>
      env.DB.prepare("INSERT INTO learning_boards (id, user_id, learning_id, title) VALUES (?, ?, ?, 'Filler')").bind(newId(), reader.id, learningId)))
    expect(await json(await my(`${learningPath}/boards/${newId()}`, 'PUT', { title: 'One too many' }), 409)).toEqual({ error: 'board_limit', limit: boards, used: boards })
  })

  it('lets only the owner delete a board or material, removing what belongs to it', async () => {
    const { reader, peer, my, board, boardId, privateSource, ownRead, sourceId, chat, learningId, addMine } = await boardFixture()
    await expectStatus(addMine(ownMaterial('My workbook', ['Page 1', privateText])), 200)
    await json(await askTutor(reader.cookie, { kind: 'learning', question: 'About this board', place: { learningId, boardId } }, chat))
    expect((await call(board, { cookie: peer.cookie, method: 'DELETE' })).status).toBe(404)
    await expectStatus(my(board, 'DELETE'), 204)
    expect((await my(board)).status).toBe(404)
    expect((await my(board, 'DELETE')).status).toBe(404)
    // A conversation about a deleted board stays in the learning without its anchor.
    expect((await json(await my(conversationPath(chat)))).conversation.place.boardId).toBeNull()

    expect((await call(privateSource, { cookie: peer.cookie, method: 'DELETE' })).status).toBe(404)
    await expectStatus(my(privateSource, 'DELETE'), 204)
    expect((await my(ownRead)).status).toBe(404)
    expect(await env.DB.prepare('SELECT COUNT(*) AS n FROM material_passages WHERE material_id = ?').bind(sourceId).first()).toEqual({ n: 0 })
  })

  it('loads mistake review with the selected example and a partial board', async () => {
    await seedExampleSkills()
    const { reader, board, boardId, learningId, my, note, chat } = await boardFixture()
    const selected = note('Question about ratios')
    const omitted = note('x'.repeat(boardObjectLimits.textChars))
    await json(await my(`${board}/items`, 'PUT', { revision: 0, put: [selected, omitted], remove: [] }))
    await sql('UPDATE learning_boards SET mistakes = 1 WHERE id = ?', boardId)
    const question = 'Review my mistakes on this board'
    scriptTool(request => userInput(request).question === question, 'use_skill', { name: 'review-mistakes' },
      () => ({ content: 'I can only see part of your board.' }))
    await sql('UPDATE site_limits SET tutor_board_tokens = ? WHERE id = 1', siteLimitRanges.tutorBoardTokens.min)
    try {
      await json(await askTutor(reader.cookie, { kind: 'learning', question, place: { learningId, boardId },
        board: { selection: [selected.id], pageSpots: [] } }, chat))
      const { body } = modelProvider.lastChat()
      expect(userInput(body)).toMatchObject({ mistakeBoard: true, boardState: {
        items: [{ id: selected.id }], selection: [selected.id], partialBoard: true,
      } })
      expect(toolResults(body.messages).get('use_skill').instructions).toContain('boardState.partialBoard')
      expect(systemPrompt(body)).toContain('This board is only partly visible')
    } finally {
      await sql('UPDATE site_limits SET tutor_board_tokens = ? WHERE id = 1', siteLimitDefaults.tutorBoardTokens)
    }
  })

  it('runs durable tutor conversations over the learner\'s own materials and the learning\'s sources', async () => {
    const { reader, peer, my, board, boardId, sourceId, chat, note, learningId, addMine } = await boardFixture()
    const [selectedNote, otherNote] = [note('A learner-owned note'), note('An unselected note')]
    await json(await my(board, 'PATCH', { title: 'Ratios', goal: 'Understand the direction of a ratio', detailsRevision: 0 }))
    await json(await my(`${board}/items`, 'PUT', { revision: 0, put: [selectedNote, otherNote], remove: [] }))
    const workbook = ownMaterial('My workbook', ['Page 1', 'A different private page.'], ['Page 4', privateText])
    await expectStatus(addMine(workbook), 200)
    const ask = (question: string, previous: number, fields: object = {}) => askTutor(reader.cookie, { kind: 'learning', question, previous, ...fields }, chat)

    const initial = { submissionId: newId(), image: tutorImage, place: { learningId, boardId } }
    const first = await json(await ask('Start from my goal', 0, initial))
    expect(first.conversation).toMatchObject({ place: { boardId } })
    expect(first.conversation).not.toHaveProperty('goal')
    expect(systemPrompt(modelProvider.lastChat().body)).toMatch(/works on one of their own boards/)
    expect((await call(conversationPath(chat), { cookie: peer.cookie })).status).toBe(404)
    expect(userInput(modelProvider.lastChat().body).goal).toBe('Understand the direction of a ratio')
    // The tutor knows which board the chat is about, and that it is not a Mistake board.
    expect(userInput(modelProvider.lastChat().body)).toMatchObject({ board: 'Ratios' })
    expect(userInput(modelProvider.lastChat().body)).not.toHaveProperty('mistakeBoard')
    const parts = contentParts(modelProvider.lastChat().body) as { type: string; text: string }[]
    expect(parts.at(-1)).toEqual({ type: 'image_url', image_url: { url: tutorImage } })
    expect(await (await my(conversationPath(chat))).text()).not.toMatch(/data:image/)
    const calls = modelProvider.calls.length
    expect((await json(await ask('Start from my goal', 0, initial))).turn.index).toBe(1)
    expect(modelProvider.calls).toHaveLength(calls)
    expect((await ask('Different message', 0, initial)).status).toBe(409)

    // The tutor reads the board's goal as it is when the learner asks.
    await json(await my(board, 'PATCH', { title: 'Ratios', goal: 'Compare two ratios', detailsRevision: 1 }))
    const second = (await json(await ask('Privateworkbookxyz', 1))).turn
    expect(userInput(modelProvider.lastChat().body).goal).toBe('Compare two ratios')
    expect(second.reply.citations[0].locator).toBe('Page 4')
    const ownCitation = second.reply.citations[0].source
    // An own material is cited as any material is: its section at its one revision, from the board's learning.
    expect(ownCitation).toEqual({ materialId: sourceId, revision: 0, sectionId: workbook.sections[1]!.id, place: { kind: 'learning', learningId, lectureId: null } })
    expect((await json(await openCitation(reader.cookie, ownCitation))).section).toEqual({
      title: 'My workbook', edition: '', locator: 'Page 4', text: privateText, format: 'plain', sourceUrl: '', own: true,
    })
    // Another learner's own material never opens, whatever place they name; its owner opens it only from its learning.
    expect((await openCitation(peer.cookie, ownCitation)).status).toBe(404)
    expect((await openCitation(peer.cookie, { ...ownCitation, place: { kind: 'search' } })).status).toBe(404)
    expect((await openCitation(reader.cookie, { ...ownCitation, place: { kind: 'search' } })).status).toBe(404)
    // A kept note is an item of the board, with the sources it rests on; it is applied just once.
    const noteProposal = `${board}/proposals/${second.reply.proposalId}`
    const keptNote = await json(await my(noteProposal, 'PUT', { revision: 1 }))
    expect(keptNote).toEqual({ revision: 2, kept: [expect.objectContaining({ id: second.reply.proposal.shapes[0].id, kind: 'note', box: { x: 10, y: 20, ...boardSizes.note },
      color: 'yellow', evidence: [{ materialId: sourceId, revision: 0, sectionId: workbook.sections[1]!.id }] })] })
    expect((await json(await my(`${board}/items`))).content.items).toContainEqual(keptNote.kept[0])
    expect((await my(noteProposal, 'PUT', { revision: 2 })).status).toBe(409)
    expect((await my(noteProposal, 'DELETE')).status).toBe(404)
    expect((await ask('Stale conversation', 1)).status).toBe(409)

    scriptBoardDrawing()
    const third = (await json(await ask('Draw the winding', 2, { board: { pageSpots: [], selection: [selectedNote.id] } }))).turn
    expect(third.reply.proposal.updates[0].id).toBe(selectedNote.id)
    const applied = await json(await my(`${board}/proposals/${third.reply.proposalId}`, 'PUT', { revision: 2 }))
    expect(applied.kept).toContainEqual(expect.objectContaining({ id: selectedNote.id, text: 'Annotated study note', evidence: expect.any(Array) }))
    expect((await json(await my(`${board}/items`))).content.items).toContainEqual(applied.kept.find((item: { id: string }) => item.id === selectedNote.id))
    const context = userInput(modelProvider.lastChat().body)
    expect(historyTurns(modelProvider.lastChat().body).filter(turn => turn.role === 'user').at(-1)!.text).toBe('Privateworkbookxyz')
    expect(context.boardState.selection).toEqual([selectedNote.id])
    // A nearby unselected item also fits the context budget.
    expect(context.boardState.items.map((item: { text?: string }) => item.text)).toContain('An unselected note')
    expect((await json(await my(`${conversationPath(chat)}?before=2`))).turns.map((turn: { index: number }) => turn.index)).toEqual([1])

    const resumed = await signedIn('learning-reader')
    const reopened = await json(await call(conversationPath(chat), { cookie: resumed.cookie }))
    // Keeping closes the proposal and preserves the original drawing in the transcript.
    const { proposal: _proposal, ...retired } = third.reply
    expect(reopened.turns.at(-1)).toEqual({ ...third, reply: { ...retired, drawing: _proposal } })
    // The proposal is kept once, with the board; the stored reply only names it.
    const stored = await env.DB.prepare('SELECT reply FROM tutor_turns WHERE id = ?').bind(third.id).first<string>('reply')
    expect(JSON.parse(stored!)).not.toHaveProperty('proposal')
    expect(JSON.parse(stored!).proposalId).toBe(third.reply.proposalId)
    const otherTranscript = newId()
    // A Mistake board is one to the tutor.
    await env.DB.prepare('UPDATE learning_boards SET mistakes = 1 WHERE id = ?').bind(boardId).run()
    await json(await askTutor(reader.cookie, { kind: 'learning', question: 'Another chat', place: { learningId, boardId } }, otherTranscript))
    expect(userInput(modelProvider.lastChat().body)).toMatchObject({ board: 'Ratios', mistakeBoard: true })
    await expectStatus(my(conversationPath(otherTranscript), 'DELETE'), 204)
    expect((await my(conversationPath(otherTranscript))).status).toBe(404)
  })

  it('names only the learner\'s own boards as a board conversation\'s place, and draws there without a selection', async () => {
    const { reader, my, learningPath, learningId, lectureId, boardId } = await boardFixture()
    const lectureBoard = newId()
    await expectStatus(my(`${learningPath}/boards/${lectureBoard}`, 'PUT', { lectureId }), 200)
    // The learner's board on a lecture belongs to the lecture's conversations, not to a board's.
    expect((await askTutor(reader.cookie, { kind: 'learning', question: 'About my lecture board', place: { learningId, boardId: lectureBoard } })).status).toBe(404)
    expect((await call(`${conversationsPath}?kind=learning&learningId=${learningId}&boardId=${lectureBoard}`, { cookie: reader.cookie })).status).toBe(404)
    // A question about the learner's own board turns the board tools on, whatever it selects.
    scriptBoardDrawing()
    const { turn } = await json(await askTutor(reader.cookie, { kind: 'learning', question: 'Draw the winding', place: { learningId, boardId } }))
    expect(turn.reply.proposal.shapes).toEqual([expect.objectContaining({ text: 'Primary winding' })])
    expect(systemPrompt(modelProvider.lastChat().body)).toMatch(/<board>/)
  })

  it('validates tutor drawings and keeps them over the learner\'s items on request', async () => {
    const { reader, peer, my, board, boardId, learningId, note } = await boardFixture()
    const mine = note('My private notes')
    await json(await my(`${board}/items`, 'PUT', { revision: 0, put: [mine], remove: [] }))
    const session = newId()
    scriptBoardDrawing()
    const selection = { board: { pageSpots: [], selection: [mine.id] } }
    const answer = (await json(await askTutor(reader.cookie, { kind: 'learning', question: 'What does the reference say?', ...selection, place: { learningId, boardId } }, session))).turn.reply
    expect(answer.proposal).toEqual({ shapes: [expect.objectContaining({ kind: 'note', text: `${boardNotePrefix}What does the reference say?` })], updates: [] })
    const diagram = (await json(await askTutor(reader.cookie, { kind: 'learning', question: 'Draw the winding', ...selection, previous: 1 }, session))).turn.reply
    expect(diagram.proposal.shapes).toEqual([expect.objectContaining({ text: 'Primary winding' })])
    // The edit of an item that was not selected is rejected.
    expect(diagram.proposal.updates.map((item: { id: string }) => item.id)).toEqual([mine.id])
    expect(diagram.explanation).toBe('The annotated diagram uses the reference [1].')
    const run = await env.DB.prepare('SELECT kind, trace FROM tutor_runs WHERE user_id = ? ORDER BY started_at DESC').bind(reader.id).first<{ kind: string; trace: string }>()
    expect(run!.kind).toBe('learning')
    expect(JSON.parse(run!.trace).toolCalls).toEqual([expect.objectContaining({ name: 'add_items', ok: true }),
      expect.objectContaining({ name: 'update_items', ok: true }), expect.objectContaining({ name: 'update_items', ok: false })])
    expect(userInput(modelProvider.lastChat().body).boardState).toMatchObject({ items: [expect.objectContaining({ id: mine.id, text: 'My private notes' })], selection: [mine.id] })
    expect((await json(await my(`${board}/items`))).content.items[0].text).toBe('My private notes')

    // Keeping the drawing applies its edit and adds its shapes in one write; the kept items carry the drawing's sources.
    const drawing = `${board}/proposals/${diagram.proposalId}`
    const sources = expect.arrayContaining([expect.objectContaining({ sectionId: expect.any(String) })])
    const kept = await json(await my(drawing, 'PUT', { revision: 1 }))
    expect(kept).toMatchObject({ revision: 2, kept: [{ ...mine, text: 'Annotated study note', evidence: sources }, expect.objectContaining({ text: 'Primary winding', evidence: sources })] })
    const saved = (await json(await my(board))).content
    expect(saved).toEqual({ revision: 2, items: kept.kept, nextCursor: null })
    expect(await json(await my(drawing, 'PUT', { revision: 2 }), 409)).toEqual({ error: 'board_changed' })
    // The learner edits kept items like their own; each keeps its evidence, which a save can neither add nor change.
    const winding = saved.items.find((item: { text: string }) => item.text === 'Primary winding')
    const { evidence, ...plainWinding } = winding
    expect(await json(await my(`${board}/items`, 'PUT', { revision: 2, put: [{ ...plainWinding, text: 'My winding label' }], remove: [mine.id] }))).toEqual({ revision: 3 })
    expect((await json(await my(board))).content).toEqual({ revision: 3, items: [{ ...winding, text: 'My winding label' }], nextCursor: null })
    expect((await my(`${board}/items`, 'PUT', { revision: 3, put: [{ ...mine, evidence }], remove: [] })).status).toBe(400)

    // With nothing selected, the tutor can still draw; it cannot edit items.
    const unselected = (await json(await askTutor(reader.cookie, { kind: 'learning', question: 'Draw the winding', previous: 2 }, session))).turn
    expect(unselected.reply.proposal.shapes).toEqual([expect.objectContaining({ text: 'Primary winding' })])
    expect(unselected.reply.proposal.updates).toEqual([])
    expect((await askTutor(peer.cookie, { kind: 'learning', question: 'Draw the winding', previous: 3 }, session)).status).toBe(404)
  })

  it('drops sources the learner can no longer use from conversations and boards', async () => {
    const { staff, reader, materialId, learningId, my, board, boardId, privateSource, sourceId, chat, note, addMine } = await boardFixture()
    const items = [note('A learner-owned note')]
    await json(await my(`${board}/items`, 'PUT', { revision: 0, put: items, remove: [] }))
    await expectStatus(addMine(ownMaterial('My workbook', ['Page 4', privateText])), 200)
    const ask = (question: string, previous: number, fields: object = {}) => askTutor(reader.cookie, { kind: 'learning', question, previous, ...fields }, chat)
    await json(await ask('Start from my goal', 0, { place: { learningId, boardId } }))
    const privateTurn = (await json(await ask('Privateworkbookxyz', 1))).turn
    scriptBoardDrawing()
    const drawn = (await json(await ask('Draw the winding', 2, { board: { pageSpots: [], selection: [items[0]!.id] } }))).turn
    await json(await my(`${board}/proposals/${drawn.reply.proposalId}`, 'PUT', { revision: 1 }))

    // The learning's material is withdrawn: what rested on it no longer shows.
    await expectStatus(manage(staff.cookie, `/materials/${materialId}`, 'PATCH', { revision: 0, action: 'withdraw' }), 200)
    expect((await json(await my(conversationPath(chat)))).turns.at(-1).reply).toBeNull()
    // The kept drawing, the learner's note the tutor annotated among it, is left out of the board while its sources are
    // unreadable; a save meanwhile keeps it, and it shows again once they are readable.
    const revoked = (await json(await my(board))).content
    expect(revoked).toEqual({ revision: 2, items: [], nextCursor: null })
    // The account export shows the board's items as the board does.
    const exportedItems = async () => (await exportedRecords(reader.cookie))
      .flatMap(record => record.kind === 'boardItem' && record.boardId === boardId ? [record.item] : [])
    expect(await exportedItems()).toEqual([])
    const later = note('Written while the material was withdrawn')
    expect(await json(await my(`${board}/items`, 'PUT', { revision: 2, put: [later], remove: [] }))).toEqual({ revision: 3 })
    expect((await json(await my(board))).content).toEqual({ revision: 3, items: [later], nextCursor: null })
    await expectStatus(manage(staff.cookie, `/materials/${materialId}`, 'PATCH', { revision: 0, action: 'publish' }), 200)
    expect((await json(await my(board))).content.items.map((item: { text: string }) => item.text))
      .toEqual(['Annotated study note', 'Primary winding', later.text])
    expect(await exportedItems()).toEqual((await json(await my(board))).content.items)

    await expectStatus(my(privateSource, 'DELETE'), 204)
    expect((await openCitation(reader.cookie, privateTurn.reply.citations[0].source)).status).toBe(404)
    expect(await env.DB.prepare('SELECT COUNT(*) AS count FROM material_passages WHERE material_id = ?').bind(sourceId).first('count')).toBe(0)
    // A material never changes once added: a replacement is a new material, which the old citation does not reach.
    await expectStatus(addMine(ownMaterial('Replacement workbook', ['Page 1', 'Different content.']), newId()), 200)
    expect((await openCitation(reader.cookie, privateTurn.reply.citations[0].source)).status).toBe(404)
    // Every turn rested on the deleted material: the first started from it among the board's sources.
    const turns = (await json(await my(conversationPath(chat)))).turns
    expect(turns.map((turn: { reply: object | null }) => turn.reply !== null)).toEqual([false, false, false])
    await json(await ask('Can we continue?', 3))
    expect(JSON.stringify(modelProvider.lastChat().body.messages)).not.toMatch(/Privateworkbookxyz|Draw the winding/)
    expect((await json(await my(board))).content.items).toEqual([later])
  })
})
