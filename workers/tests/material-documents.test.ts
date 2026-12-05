import { seedModelProfile } from './helpers/ai'
import { env } from 'cloudflare:workers'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { materialDocumentLimits, newId } from '@testready/shared'
import { removeUnusedMaterialDocuments } from '../src/catalog/material-documents'
import { api, call, expectStatus, json, manage, upload } from './helpers/api'
import { toolCall, toolResults, userInput } from './helpers/completion'
import { publishedPractice, question, signedIn, sql, type TestAccount, grant } from './helpers/fixtures'
import { author, learningFixture, sendTurn } from './helpers/learning'
import { modelProvider } from './helpers/model-provider'

beforeEach(() => seedModelProfile('openai/gpt-4o', 'openrouter'))


const pdf = (marker = 'deck') => new TextEncoder().encode(`%PDF-1.4\n% ${marker}\n%%EOF\n`)
const slideOne = 'Slide one explains windingdeckalpha turns.'
const slideTwo = 'Slide two checks the windingdeckbeta count.'
const uploadDocument = (cookie: string, material: string, revision: number, body: BodyInit = pdf(), pages = 2, type = 'application/pdf') =>
  upload(`${api}/manager/materials/${material}/document?revision=${revision}&pages=${pages}`, cookie, type, body, 'PUT')

/** A two-slide deck in `collectionId`: its sections name their pages and it keeps its PDF; published unless told otherwise. */
async function deck(staff: TestAccount, collectionId: string, { publish = true, title = 'Winding slides' } = {}) {
  const id = newId()
  const sections = [
    { id: newId(), locator: 'Slide 1', text: slideOne, page: 1 },
    { id: newId(), locator: 'Slide 2', text: slideTwo, page: 2 },
  ]
  const input = { collectionId, title, edition: '', sourceUrl: '', bankSlugs: [], sections }
  await expectStatus(manage(staff.cookie, `/materials/${id}`, 'PUT', { ...input, revision: null }), 204)
  const { material: { document } } = await json(await uploadDocument(staff.cookie, id, 0), 201)
  if (publish) await expectStatus(manage(staff.cookie, `/materials/${id}`, 'PATCH', { action: 'publish', revision: 1 }), 204)
  return { id, sections, document, input, revision: 1 }
}

const slidesItem = (material: { id: string; revision: number }, page = 1, fields: object = {}) => ({
  id: newId(), kind: 'slides', x: 0, y: 0, width: 744, height: 470, text: 'Winding slides', color: 'ink',
  document: { materialId: material.id, revision: material.revision }, page, ...fields,
})

describe('material documents', () => {
  it('keep a material\'s original document with its draft, publish it, and serve it to readers of its collection', async () => {
    const { staff, reader, peer, sourceCollection } = await learningFixture()
    const id = newId()
    const sections = [{ id: newId(), locator: 'Slide 1', text: slideOne, page: 1 }, { id: newId(), locator: 'Slide 2', text: slideTwo, page: 2 }]
    const input = { collectionId: sourceCollection, title: 'Winding slides', edition: '', sourceUrl: '', bankSlugs: [], sections }
    await expectStatus(manage(staff.cookie, `/materials/${id}`, 'PUT', { ...input, revision: null }), 204)
    expect((await manage(staff.cookie, `/materials/${id}`, 'PUT', { ...input, sections: [{ ...sections[0], page: materialDocumentLimits.pages + 1 }], revision: 0, keepDocument: true })).status).toBe(400)

    // Only the material's staff upload it; a learner is refused and staff scoped to another collection find nothing.
    expect((await uploadDocument(reader.cookie, id, 0)).status).toBe(403)
    const scoped = await signedIn('scoped-editor', { role: 'manager' })
    const elsewhere = await publishedPractice(staff.cookie, [question()], { title: 'Another collection' })
    await env.DB.batch(['content.read', 'content.write'].map(permission => env.DB.prepare(
      'INSERT INTO collection_management_grants (user_id, collection_id, permission) VALUES (?, ?, ?)').bind(scoped.id, elsewhere.collection, permission)))
    expect((await uploadDocument(scoped.cookie, id, 0)).status).toBe(404)

    // A PDF, within the size and page limits, at the draft's revision.
    expect((await uploadDocument(staff.cookie, id, 0, new TextEncoder().encode('not a pdf'))).status).toBe(400)
    expect((await uploadDocument(staff.cookie, id, 0, pdf(), 2, 'application/octet-stream')).status).toBe(400)
    expect((await uploadDocument(staff.cookie, id, 0, pdf(), materialDocumentLimits.pages + 1)).status).toBe(400)
    expect((await uploadDocument(staff.cookie, id, 0, new Uint8Array(materialDocumentLimits.bytes + 1))).status).toBe(413)
    expect(await json(await uploadDocument(staff.cookie, id, 5), 409)).toEqual({ error: 'management_conflict' })
    const { material } = await json(await uploadDocument(staff.cookie, id, 0, pdf('first')), 201)
    const { document } = material
    expect(material).toEqual({ id, collectionId: sourceCollection, title: 'Winding slides', revision: 1, publishedRevision: null,
      document: { id: expect.any(String), contentType: 'application/pdf', pages: 2, bytes: pdf('first').byteLength } })
    expect(await env.MATERIAL_DOCUMENTS.head(`${id}/${document.id}`)).not.toBeNull()

    // Staff read the draft's document; a save keeps it unless it says otherwise.
    expect((await json(await manage(staff.cookie, `/materials/${id}`))).material).toMatchObject({ revision: 1, document, sections })
    const draft = await manage(staff.cookie, `/materials/${id}/document`)
    expect(draft.headers.get('Content-Type')).toBe('application/pdf')
    expect(new TextDecoder().decode(await draft.arrayBuffer())).toContain('first')
    await expectStatus(manage(staff.cookie, `/materials/${id}`, 'PUT', { ...input, edition: 'Second', revision: 1, keepDocument: true }), 204)
    expect((await json(await manage(staff.cookie, `/materials/${id}`))).material).toMatchObject({ revision: 2, edition: 'Second', document })

    // Publishing carries the document; readers of the collection get it, with byte ranges, at the published revision only.
    const published = `${api}/learning/documents/${id}/2`
    expect((await call(published, { cookie: reader.cookie })).status).toBe(404)
    await expectStatus(manage(staff.cookie, `/materials/${id}`, 'PATCH', { action: 'publish', revision: 2 }), 204)
    const whole = await call(published, { cookie: reader.cookie })
    expect(whole.status).toBe(200)
    // A stored document never changes, so the reader's browser may keep it.
    expect(whole.headers.get('Cache-Control')).toBe(`private, max-age=${materialDocumentLimits.browserCacheSeconds}, immutable`)
    expect(new TextDecoder().decode(await whole.arrayBuffer())).toContain('first')
    const part = await call(published, { cookie: reader.cookie, headers: { Range: 'bytes=0-3' } })
    expect([part.status, part.headers.get('Content-Range')]).toEqual([206, `bytes 0-3/${document.bytes}`])
    expect(new TextDecoder().decode(await part.arrayBuffer())).toBe('%PDF')
    expect((await call(`${api}/learning/documents/${id}/1`, { cookie: reader.cookie })).status).toBe(404)
    expect((await call(published, { cookie: peer.cookie })).status).toBe(404)
    expect((await call(published, { cookie: (await signedIn('no-learning')).cookie })).status).toBe(403)

    // Learners see which cited sections come from a document page, and authors see the documents they can show.
    expect((await json(await manage(staff.cookie, `/materials/${id}`))).material.sections[0].page).toBe(1)

    // Removing it with a save and publishing leaves the stored object unused; the cleanup removes it after the window.
    await expectStatus(manage(staff.cookie, `/materials/${id}`, 'PUT', { ...input, keepDocument: false, revision: 2 }), 204)
    expect((await json(await manage(staff.cookie, `/materials/${id}`))).material.document).toBeNull()
    await expectStatus(manage(staff.cookie, `/materials/${id}`, 'PATCH', { action: 'publish', revision: 3 }), 204)
    expect((await call(`${api}/learning/documents/${id}/3`, { cookie: reader.cookie })).status).toBe(404)
    const kept = await deck(staff, sourceCollection, { title: 'Kept deck' })
    await removeUnusedMaterialDocuments(env)
    expect(await env.MATERIAL_DOCUMENTS.head(`${id}/${document.id}`)).not.toBeNull()
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(Date.now() + materialDocumentLimits.claimMs + 1)
    await removeUnusedMaterialDocuments(env)
    vi.useRealTimers()
    expect(await env.MATERIAL_DOCUMENTS.head(`${id}/${document.id}`)).toBeNull()
    expect(await env.MATERIAL_DOCUMENTS.head(`${kept.id}/${kept.document.id}`)).not.toBeNull()
  })
})

describe('slides on boards and lectures', () => {
  it('show a deck on a learner\'s board with notes anchored to its pages', async () => {
    const fixture = await learningFixture()
    const { staff, reader, sourceCollection, learningPath } = fixture
    await fixture.publishAll()
    const slides = await deck(staff, sourceCollection)
    await grant(reader.id, 'learning.boards')
    const board = newId()
    await json(await call(`${learningPath}/boards/${board}`, { cookie: reader.cookie, method: 'PUT', body: { title: 'Slides' } }))
    const save = (items: object[], revision = 0) => call(`${learningPath}/boards/${board}/canvas`, { cookie: reader.cookie, method: 'PUT', body: { revision, items } })
    const player = slidesItem(slides)
    const note = { id: newId(), kind: 'note', x: 800, y: 0, width: 240, height: 156, text: 'Turns add up.', color: 'amber', anchor: { item: player.id, page: 2 } }
    const { canvas } = await json(await save([player, note]))
    expect(canvas.items).toEqual([player, note])
    // A slides player needs its document and page; other kinds have neither.
    const { page: _page, ...pageless } = slidesItem(slides)
    const { document: _document, ...documentless } = slidesItem(slides)
    for (const item of [pageless, documentless, { ...note, id: newId(), page: 1 }, slidesItem(slides, 0)]) {
      expect((await save([item], 1)).status).toBe(400)
    }
  })

  it('shows on a lecture canvas only a published deck of the learning\'s collection, at a page the deck has', async () => {
    const fixture = await learningFixture()
    const { staff, practice, readers, sourceCollection, lectureId, author: staffAuthor } = fixture
    const slides = await deck(staff, sourceCollection)
    const draftOnly = await deck(staff, sourceCollection, { publish: false, title: 'Unpublished deck' })
    const canvas = (items: object[], revision: number, cookie = staff.cookie, lecture = lectureId) =>
      author(cookie, `/lectures/${lecture}/canvas`, 'PUT', { revision, items })
    expect(await json(await canvas([slidesItem(slides, 3)], 1), 409)).toEqual({ error: 'learning_sources_changed' })
    expect((await canvas([slidesItem({ id: draftOnly.id, revision: 1 })], 1)).status).toBe(409)
    expect((await json(await canvas([slidesItem(slides, 2)], 1))).canvas.revision).toBe(2)
    expect((await json(await staffAuthor(`/lectures/${lectureId}`))).lecture.items[0]).toMatchObject({ kind: 'slides', page: 2 })

    // A learner's own learning shows only decks of its collection, not one of another collection the learner can read.
    const creator = await signedIn('deck-creator', { permissions: ['learning.view', 'learning.create'] })
    await sql('INSERT INTO group_members (group_id, user_id) VALUES (?, ?)', readers, creator.id)
    const [own, module, lecture] = [newId(), newId(), newId()]
    await expectStatus(author(creator.cookie, `/learnings/${own}`, 'PUT', { collectionId: practice.collection, title: 'Mine', description: '', references: [], revision: null, owned: true }), 200)
    await expectStatus(author(creator.cookie, `/modules/${module}`, 'PUT', { learningId: own, title: 'Basics', description: '', revision: null }), 200)
    await expectStatus(author(creator.cookie, `/lectures/${lecture}`, 'PUT', {
      learningId: own, moduleId: module, title: 'Mine', objectives: '', revision: null, links: [], references: [], practice: null,
    }), 200)
    const elsewhere = await deck(staff, (await publishedPractice(staff.cookie, [question()], { title: 'Another collection' })).collection, { title: 'Elsewhere' })
    expect((await canvas([slidesItem(elsewhere)], 0, creator.cookie, lecture)).status).toBe(409)
    expect((await json(await canvas([slidesItem(slides)], 0, creator.cookie, lecture))).canvas.revision).toBe(1)
  })

  it('lets the tutor teach from the slide on screen but not place decks itself', async () => {
    const fixture = await learningFixture()
    const { staff, reader, sourceCollection, lectureId, lectureDetails, reference, sessions, author: staffAuthor } = fixture
    await fixture.publishAll()
    const slides = await deck(staff, sourceCollection)
    // The lecture cites the deck's first slide beside its own section.
    const cited = { materialId: slides.id, revision: 1, sectionId: slides.sections[0]!.id }
    expect((await json(await staffAuthor(`/lectures/${lectureId}`, 'PUT', { ...lectureDetails, references: [reference, cited], revision: 1 }))).lecture.revision).toBe(2)
    await expectStatus(staffAuthor(`/lectures/${lectureId}`, 'PATCH', { action: 'publish', revision: 2 }), 200)
    const material = (await json(await call(fixture.lecturePath, { cookie: reader.cookie }))).lecture.sections
      .find((section: { materialId: string }) => section.materialId === slides.id)
    expect(material).toMatchObject({ page: 1, document: slides.document })

    const deckKey = `${slides.id}:${slides.sections[0]!.id}`
    const ask = (slide: object, citedSections: string[]) => sendTurn(`${sessions}/${newId()}`, reader.cookie, 'What does this slide show?',
      { session: { lectureId }, items: [], citedSections, slide })
    const onScreen = { materialId: slides.id, revision: 1, page: 1 }
    // The slide must come from a section the chat cites and the learner selected.
    expect(await json(await ask(onScreen, [`${reference.materialId}:${reference.sectionId}`]), 409)).toEqual({ error: 'learning_sources_changed' })
    expect(await json(await ask({ ...onScreen, page: 2 }, [deckKey]), 409)).toEqual({ error: 'learning_sources_changed' })
    const { turn } = await json(await ask(onScreen, [deckKey]))
    const input = userInput(modelProvider.lastChat().body)
    expect(input.slidePage).toEqual({ title: 'Winding slides', page: 1 })
    expect(input.studyMaterials).toEqual(expect.arrayContaining([expect.objectContaining({ text: slideOne })]))
    expect(JSON.stringify(input.studyMaterials)).not.toContain(slideTwo)
    expect(turn.reply.citations).toEqual(expect.arrayContaining([expect.objectContaining({ title: 'Winding slides', locator: 'Slide 1' })]))

    // The tutor's drawing tools cannot place a deck on the board.
    modelProvider.script(request => {
      if (userInput(request).question !== 'Put the slides here') return undefined
      if (toolResults(request.messages).size) return { content: 'Open the slides from Materials instead.' }
      return { tool_calls: [toolCall('slides', 'add_items', { items: [{ kind: 'slides', x: 0, y: 0, width: 744, height: 470, text: 'Deck', color: 'ink' }] })] }
    })
    const placed = await json(await sendTurn(`${sessions}/${newId()}`, reader.cookie, 'Put the slides here', { session: { lectureId }, items: [] }))
    expect(placed.turn.reply.canvas?.shapes ?? []).toEqual([])
    expect(toolResults(modelProvider.lastChat().body.messages).get('slides').error).toBeTruthy()
    const addItems = modelProvider.lastChat().body.tools!.find(tool => tool.function.name === 'add_items')!
    expect(JSON.stringify(addItems)).not.toMatch(/"slides"/)
  })

  it('places a slide in drafted and written lecture steps when the lecture cites it', async () => {
    const fixture = await learningFixture()
    const { staff, sourceCollection, lectureId, lectureDetails, reference, author: staffAuthor } = fixture
    const slides = await deck(staff, sourceCollection)
    const cited = { materialId: slides.id, revision: 1, sectionId: slides.sections[0]!.id }
    expect((await json(await staffAuthor(`/lectures/${lectureId}`, 'PUT', { ...lectureDetails, references: [reference, cited], revision: 1 }))).lecture.revision).toBe(2)

    // The drafter shows the slide it names, and drops a label that is not a slide.
    const step = (fields: object) => ({
      purpose: 'explain', title: 'Slide', narration: 'Look at the slide.', explanation: 'The slide shows the turns.', keyPoints: [], example: '',
      diagram: { nodes: [], edges: [] }, sources: ['S2'], clip: '', slide: '', quiz: '', ...fields,
    })
    let prompt = ''
    modelProvider.script(request => {
      if (!request.messages[0] || !JSON.stringify(request.messages[0]).includes('You are an expert teacher')) return undefined
      prompt = JSON.stringify(request.messages)
      return { tool_calls: [toolCall('draft', 'submit_result', { steps: [step({ slide: 'S2' }), step({ title: 'Not a slide', sources: ['S1'], slide: 'S1' })] })] }
    })
    const { lecture } = await json(await staffAuthor(`/lectures/${lectureId}/draft`, 'POST', { instructions: '', revision: 2 }))
    expect(prompt).toContain('(slide 1)')
    const players = (lecture.items as { kind: string; page?: number; document?: object }[]).filter(item => item.kind === 'slides')
    expect(players).toEqual([expect.objectContaining({ page: 1, document: { materialId: slides.id, revision: 1 } })])

    // Written steps resolve a slide among the sections the lecture may cite, and name one they cannot use.
    const written = {
      title: 'Written', narration: 'Here it is.', explanation: 'See the slide.', keyPoints: [], example: '', diagram: { nodes: [], edges: [] },
      sources: [cited],
    }
    const result = await json(await staffAuthor(`/lectures/${lectureId}/steps`, 'PUT', { revision: 3, steps: [
      { ...written, slide: { materialId: slides.id, revision: 1, page: 1 } },
      { ...written, title: 'Unreachable', slide: { materialId: slides.id, revision: 1, page: 3 } },
    ] }))
    expect(result.lecture.revision).toBe(4)
    expect(result.unknown).toHaveLength(1)
    const items = (await json(await staffAuthor(`/lectures/${lectureId}`))).lecture.items as { kind: string; page?: number }[]
    expect(items.filter(item => item.kind === 'slides').map(item => item.page)).toEqual([1])
  })
})
