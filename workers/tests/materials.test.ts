import { env } from 'cloudflare:workers'
import {
  materialFileLimits, materialLimits, materialSectionLimits, newId, pageLimits, siteLimitDefaults, storedFileLimits, type ManagedMaterial, type MaterialSection,
} from '@testready/shared'
import { describe, expect, it } from 'vitest'
import { removeUnfinishedSaves } from '../src/catalog/materials'
import { removeUnusedFiles } from '../src/learning/stored-file-uses'
import { MaterialRepository } from '../src/management/material-repository'
import { call, expectStatus, json, streamStatus } from './helpers/api'
import { count, practiceSetSave, question, sql } from './helpers/fixtures'
import {
  afterWindow, audioFile, docxFile, largePdf, longSections, partRequests, pdfFile, readAll, saveMaterial, sha256Of, uploadOriginal, type MaterialInput, type OriginalFile,
} from './helpers/materials'
import { organization, sessionDigestOf, type TestMember, type TestOrganization } from './helpers/organizations'

const section = (text: string, more: Partial<MaterialSection> = {}): MaterialSection => ({ id: newId(), locator: '', text, format: 'plain', ...more })
const details = (collectionId: string, more: Partial<MaterialInput> = {}): MaterialInput =>
  ({ collectionId, title: 'Handbook', edition: '', sourceUrl: '', practiceSetIds: [], file: null, sections: [section('Text.')], ...more })
const fileAt = (org: TestOrganization, collection: string, key: string) => org.path(`/collections/${collection}/material-files/${key}`)
const readOf = (org: TestOrganization, who: TestMember, id: string, revision = 0) => org.call(who, `/materials/${id}/revisions/${revision}`)
const originalOf = (org: TestOrganization, who: TestMember, id: string, revision = 0, headers = {}) => call(org.path(`/materials/${id}/revisions/${revision}/file`), { cookie: who.cookie, headers })
const publish = (org: TestOrganization, id: string, revision = 0, who = org.owner) => org.call(who, `/materials/${id}/publication`, 'PUT', { revision })
/** The passages of an organization's materials found by the words `query`. */
const found = async (query: string) => (await env.DB.prepare(`SELECT p.material_id AS id FROM material_search JOIN material_passages p ON p.rowid = material_search.rowid
  WHERE material_search MATCH ?`).bind(query).all<{ id: string }>()).results.map(row => row.id)
const organizationTermOf = (org: TestOrganization) => `org${org.id.replaceAll('-', '')}`

describe('collection materials', () => {
  it('keep an original with the draft, read by staff and, once published in an open collection, by its learners', async () => {
    const org = await organization()
    const [physics, maths] = [await org.collection(), await org.collection()]
    const [author, learner, visitor] = [await org.member('author'), await org.member('learner', 'learner'), await org.member('visitor')]
    await org.give(author.id, 'author', physics)
    const key = newId()
    expect((await uploadOriginal(fileAt(org, physics, key), learner.cookie, pdfFile())).status).toBe(403)
    expect((await uploadOriginal(fileAt(org, maths, key), author.cookie, pdfFile())).status).toBe(404)

    // A file of a material format, whose bytes start as the format does and match the SHA-256 the browser declares.
    const refused = (file: OriginalFile, sha256?: string) => uploadOriginal(fileAt(org, physics, newId()), author.cookie, file, sha256)
    expect((await refused({ ...pdfFile(), bytes: new TextEncoder().encode('not a pdf') })).status).toBe(400)
    expect((await refused({ ...pdfFile(), type: 'application/octet-stream' })).status).toBe(400)
    expect((await refused(pdfFile(), await sha256Of(pdfFile('other').bytes))).status).toBe(400)
    expect(await json(await refused({ ...pdfFile(), name: `${'n'.repeat(materialLimits.fileName)}.pdf` }), 400)).toEqual({ error: 'material_file_name_too_long' })
    expect((await env.FILES.list({ prefix: org.id })).objects).toEqual([])

    const { file } = await json(await uploadOriginal(fileAt(org, physics, key), author.cookie, pdfFile('first')), 201)
    expect(file).toEqual({ id: key, name: 'Winding pages.pdf', type: 'application/pdf', bytes: pdfFile('first').bytes.byteLength })
    // A retry of the same bytes is the same file; other bytes, and another collection, may not have the key.
    await expectStatus(uploadOriginal(fileAt(org, physics, key), author.cookie, pdfFile('first')), 201)
    expect(await json(await uploadOriginal(fileAt(org, physics, key), author.cookie, pdfFile('other')), 409)).toEqual({ error: 'stored_file_conflict' })
    expect((await uploadOriginal(fileAt(org, maths, key), org.owner.cookie, pdfFile('first'))).status).toBe(404)

    // A draft names an original of its own collection only, and is saved by whoever may write there.
    const id = newId()
    const sections = [section('Page one explains turns.', { locator: 'Page 1', page: 1 }), section('Page two checks the count.', { locator: 'Page 2', page: 2 })]
    const input = details(physics, { title: 'Winding pages', sections })
    const foreign = (await json(await uploadOriginal(fileAt(org, maths, newId()), org.owner.cookie, pdfFile()), 201)).file.id
    for (const other of [foreign, newId()]) expect(await json(await saveMaterial(org, org.owner, id, { ...input, file: other }, null), 409)).toEqual({ error: 'source_unavailable' })
    expect((await saveMaterial(org, learner, id, input, null)).status).toBe(403)
    expect((await saveMaterial(org, author, id, details(maths), null)).status).toBe(404)
    expect((await json(await saveMaterial(org, author, id, { ...input, file: key }, null))).material).toEqual({
      id, collectionId: physics, title: 'Winding pages', revision: 0, publishedRevision: null, state: 'draft', can: ['content.read', 'content.write', 'content.tutor.preview'],
      changed: { at: expect.any(Number), by: { id: author.id, name: 'author' }, agent: null },
    })
    expect((await json(await org.call(author, `/materials/${id}`))).material).toMatchObject({ id, revision: 0, file, practiceSets: [] })

    // Staff read the draft and its original at its revision; learners wait for the publication, and an open collection.
    const { collectionId: _collection, sections: _sections, ...shown } = input
    expect(await json(await readOf(org, author, id))).toEqual({ material: { ...shown, id, revision: 0, own: false, file }, sections, next: null })
    expect(new TextDecoder().decode(await (await originalOf(org, author, id)).arrayBuffer())).toContain('first')
    expect((await readOf(org, learner, id)).status).toBe(404)
    expect((await publish(org, id, 0, author)).status).toBe(403)
    await expectStatus(publish(org, id), 200)
    expect((await readOf(org, learner, id)).status).toBe(404)
    await org.open(physics)
    expect(await json(await readOf(org, learner, id))).toMatchObject({ material: { own: false, file }, sections })
    const whole = await originalOf(org, learner, id)
    // An original never changes under its key, so the reader's browser may keep it; a PDF is shown in place.
    expect(whole.headers.get('Cache-Control')).toBe(`private, max-age=${storedFileLimits.cacheSeconds}, immutable`)
    expect([whole.headers.get('X-Content-Type-Options'), whole.headers.get('Content-Disposition')]).toEqual(['nosniff', null])
    await whole.arrayBuffer()
    const part = await originalOf(org, learner, id, 0, { Range: 'bytes=0-3' })
    expect([part.status, new TextDecoder().decode(await part.arrayBuffer())]).toEqual([206, '%PDF'])
    expect((await readOf(org, visitor, id)).status).toBe(404)
    // Someone let into this material alone reads it.
    await org.give(visitor.id, 'preview-reader', id)
    await expectStatus(readOf(org, visitor, id), 200)

    // Learners read the published revision until the next is published; one nothing holds is gone with its passages.
    await expectStatus(saveMaterial(org, author, id, { ...input, file: null }, 0), 200)
    expect((await readOf(org, learner, id, 1)).status).toBe(404)
    await expectStatus(readOf(org, learner, id), 200)
    await expectStatus(publish(org, id, 1), 200)
    expect(await streamStatus(originalOf(org, learner, id, 1))).toBe(404)
    expect((await readOf(org, learner, id)).status).toBe(404)
    for (const table of ['sections', 'passages']) expect(await count(`SELECT COUNT(*) AS count FROM material_${table} WHERE material_id = ? AND revision = 0`, id)).toBe(0)
    // Publishing what is published changes nothing; withdrawing says what is left.
    expect((await json(await publish(org, id, 1))).material).toMatchObject({ state: 'published' })
    expect((await json(await org.call(org.owner, `/materials/${id}/publication`, 'DELETE'))).material).toMatchObject({ state: 'draft', publishedRevision: null })
    expect((await readOf(org, learner, id, 1)).status).toBe(404)
    await expectStatus(readOf(org, author, id, 1), 200)
    expect((await org.audited()).map(entry => entry.action).filter(action => action.startsWith('material'))).toEqual(
      ['material.created', 'material.published', 'material.updated', 'material.published', 'material.withdrawn'])
  })

  it('save a document\'s original to be downloaded rather than shown, and need no text', async () => {
    const org = await organization()
    const collection = await org.collection()
    const upload = async (file: OriginalFile) => (await json(await uploadOriginal(fileAt(org, collection, newId()), org.owner.cookie, file), 201)).file.id
    const [workbook, recording] = [newId(), newId()]
    await expectStatus(saveMaterial(org, org.owner, workbook, details(collection, { file: await upload(docxFile) }), null), 200)
    const served = await originalOf(org, org.owner, workbook)
    expect(served.headers.get('Content-Disposition')).toBe(`attachment; filename*=UTF-8''Workbook.docx`)
    await served.arrayBuffer()
    // A recording nobody transcribed is a material too.
    await expectStatus(saveMaterial(org, org.owner, recording, details(collection, { title: 'Recording', file: await upload(audioFile), sections: [] }), null), 200)
    expect(await json(await readOf(org, org.owner, recording))).toMatchObject({ material: { title: 'Recording', file: { name: 'Lecture.mp3' } }, sections: [], next: null })
  })

  it('say who changed them last, and through which agent', async () => {
    const org = await organization()
    const [collection, id] = [await org.collection(), newId()]
    const author = await org.member('author', 'author')
    await expectStatus(saveMaterial(org, org.owner, id, details(collection), null), 200)
    const session = await org.agent(author)
    const agent = (await env.DB.prepare('SELECT id FROM agent_connections WHERE member_id = ?').bind(author.id).first<string>('id'))!
    await org.give(agent, 'agent-author')
    const { sections: _sections, file, ...input } = details(collection, { title: 'By an agent' })
    const { collectionId: _collection, ...draft } = input
    const saved = await new MaterialRepository({ db: env.DB, organization: org.id, session }).saveDetails(id, collection, draft, file, 0)
    // An agent reads and writes, and is offered no more, whatever its person may do.
    expect(saved).toMatchObject({ state: 'draft', changed: { by: { id: author.id, name: 'author' }, agent: 'Agent' }, can: ['content.read', 'content.write'] })
    expect((await json(await org.call(org.owner, `/collections/${collection}/materials`))).items[0].changed).toMatchObject({ by: { name: 'author' }, agent: 'Agent' })
  })

  it('are listed a page at a time, by title', async () => {
    const org = await organization()
    const collection = await org.collection()
    const ids = Array.from({ length: pageLimits.managerMaterials + 1 }, () => newId())
    await sql(`INSERT INTO resources (organization_id, id, kind, parent_id) SELECT ?1, value, 'material', ?2 FROM json_each(?3)`, org.id, collection, JSON.stringify(ids))
    await sql(`INSERT INTO materials (organization_id, id, collection_id, draft) SELECT ?1, value, ?2, json_object('title', printf('Book %02d', key)) FROM json_each(?3)`, org.id, collection, JSON.stringify(ids))
    const first = await json(await org.call(org.owner, `/collections/${collection}/materials`))
    expect(first.items.map((material: ManagedMaterial) => material.id)).toEqual(ids.slice(0, -1))
    expect(await json(await org.call(org.owner, `/collections/${collection}/materials?cursor=${encodeURIComponent(first.nextCursor)}`))).toMatchObject({ items: [{ id: ids.at(-1) }], nextCursor: null })
  })

  it('support practice sets their author may read, and keep those another linked', async () => {
    const org = await organization()
    const [physics, maths] = [await org.collection(), await org.collection()]
    const set = async (collectionId: string, title: string) => {
      const id = newId()
      await expectStatus(org.call(org.owner, `/practice-sets/${id}`, 'PUT', practiceSetSave({ collectionId, title, questions: [question()], revision: null })), 200)
      return id
    }
    const [mine, theirs] = [await set(physics, 'Mine'), await set(maths, 'Theirs')]
    const author = await org.member('author')
    await org.give(author.id, 'author', physics)
    const id = newId()
    const input = details(physics, { practiceSetIds: [mine] })
    for (const other of [theirs, newId(), physics]) expect((await saveMaterial(org, author, id, { ...input, practiceSetIds: [mine, other] }, null)).status).toBe(409)
    expect((await saveMaterial(org, author, id, { ...input, practiceSetIds: [mine, mine] }, null)).status).toBe(400)
    await expectStatus(saveMaterial(org, author, id, input, null), 200)
    await expectStatus(saveMaterial(org, org.owner, id, { ...input, practiceSetIds: [mine, theirs] }, 0), 200)
    // The author goes on with it, without learning what the other set is.
    await expectStatus(saveMaterial(org, author, id, { ...input, title: 'Second edition', practiceSetIds: [mine, theirs] }, 1), 200)
    expect((await json(await org.call(author, `/materials/${id}`))).material).toMatchObject({ practiceSetIds: [mine, theirs], practiceSets: [{ id: mine, title: 'Mine' }] })
  })
})

describe('material text of any size', () => {
  it('is saved in batches, and read and searched page by page', async () => {
    const org = await organization()
    const [collection, id] = [await org.collection(), newId()]
    const sections = longSections(64, 15_625, 'Book chapter')
    await expectStatus(saveMaterial(org, org.owner, id, details(collection, { title: 'Whole book', sections }), null), 200)
    const read = await readAll(org, org.owner, id, 0)
    expect(read.sections).toEqual(sections)
    expect(read.pages).toBeGreaterThan(10)
    // A search names its organization, whose materials alone it finds.
    expect(new Set(await found(`${organizationTermOf(org)} AND sectionword63`))).toEqual(new Set([id]))
    expect(await found(`${organizationTermOf(await organization())} AND sectionword63`)).toEqual([])
  })

  it('stays when its details alone are saved, found by the new title', async () => {
    const org = await organization()
    const [collection, id] = [await org.collection(), newId()]
    const input = details(collection, { title: 'Firsttitle', sections: [section('Keptwords here.', { locator: 'One' }), section('More text.')] })
    await expectStatus(saveMaterial(org, org.owner, id, input, null), 200)
    const { sections, ...renamed } = { ...input, title: 'Secondtitle', edition: 'Revised' }
    const save = (revision: number | null) => org.call(org.owner, `/materials/${id}`, 'PUT', { ...renamed, revision, keepSections: true })
    expect((await json(await save(0))).material).toMatchObject({ title: 'Secondtitle', revision: 1 })
    // Too late: the answer holds the material as it is now.
    expect(await json(await save(0), 409)).toMatchObject({ error: 'management_conflict', current: { id, title: 'Secondtitle', revision: 1 } })
    expect((await save(null)).status).toBe(400)
    expect((await readAll(org, org.owner, id, 1)).sections).toEqual(sections)
    expect(await found(`${organizationTermOf(org)} AND secondtitle AND keptwords`)).toEqual([id])
    expect(await found(`${organizationTermOf(org)} AND firsttitle`)).toEqual([])
  })

  it('is refused past each limit with its own error, cutting nothing', async () => {
    const org = await organization()
    const collection = await org.collection()
    const refused = async (more: Partial<MaterialInput>) => (await json(await saveMaterial(org, org.owner, newId(), details(collection, more), null), 400)).error
    expect(await refused({ title: 't'.repeat(materialLimits.title + 1) })).toBe('material_title_too_long')
    expect(await refused({ edition: 'e'.repeat(materialLimits.edition + 1) })).toBe('material_edition_too_long')
    expect(await refused({ sections: [section('Text.', { locator: 'l'.repeat(materialLimits.locator + 1) })] })).toBe('material_locator_too_long')
    expect(await refused({ sections: [section('x'.repeat(materialSectionLimits.batchChars + 1))] })).toBe('material_section_too_long')
    const longest = details(collection, { title: 't'.repeat(materialLimits.title), edition: 'e'.repeat(materialLimits.edition),
      sections: [section('x'.repeat(materialSectionLimits.batchChars), { locator: 'l'.repeat(materialLimits.locator) })] })
    const id = newId()
    await expectStatus(saveMaterial(org, org.owner, id, longest, null), 200)
    expect(await json(await readOf(org, org.owner, id))).toMatchObject({ material: { title: longest.title, edition: longest.edition }, sections: longest.sections })
    const { sections: _sections, ...begun } = details(collection)
    const { save } = await json(await org.call(org.owner, `/materials/${newId()}`, 'PUT', { ...begun, revision: null }))
    const batch = async (sections: unknown[], last = true) => (await json(await org.call(org.owner, `/materials/${id}/sections`, 'PUT', { save, from: 0, sections, last }), 400)).error
    expect(await batch([0, 1].map(() => section('x'.repeat(materialSectionLimits.batchChars / 2 + 1))))).toBe('material_batch_too_large')
    // A section names its text's format, one of those readers show; only the last batch may be empty.
    for (const format of [undefined, 'html']) expect(await batch([{ ...section('Text.'), format }])).toBe('invalid_request')
    expect(await batch([], false)).toBe('invalid_request')
  })

  it('keeps the draft it had when a save is interrupted, and lets a new save replace it', async () => {
    const org = await organization()
    const collection = await org.collection()
    const learner = await org.member('learner', 'learner')
    const id = newId()
    const before = details(collection, { title: 'As it was' })
    await expectStatus(saveMaterial(org, org.owner, id, before, null), 200)
    await expectStatus(publish(org, id), 200)
    await org.open(collection)
    const sections = longSections(4, materialSectionLimits.batchChars - 100, 'Part')
    const { sections: _sections, ...rewritten } = details(collection, { title: 'Rewritten' })
    const { revision, save } = await json(await org.call(org.owner, `/materials/${id}`, 'PUT', { ...rewritten, revision: 0 }))
    expect(revision).toBe(1)
    const batch = (body: object) => org.call(org.owner, `/materials/${id}/sections`, 'PUT', { save, ...body })
    // A replayed batch answers as it did; changed content at the same position is refused, and a batch out of order.
    for (let sent = 0; sent < 2; sent++) expect(await json(await batch({ from: 0, sections: sections.slice(0, 1), last: false }))).toEqual({ written: 1 })
    for (const changed of [{ text: 'different text' }, { locator: 'different locator' }, { page: 2 }, { format: 'markdown' }]) {
      expect(await json(await batch({ from: 0, sections: [{ ...sections[0]!, ...changed }], last: false }), 409)).toEqual({ error: 'material_save_changed' })
    }
    expect(await json(await batch({ from: 2, sections: sections.slice(2, 3), last: false }), 409)).toEqual({ error: 'material_save_changed' })
    expect(await json(await batch({ from: 0, sections: [], last: true }), 409)).toEqual({ error: 'material_save_changed' })
    expect((await batch({ from: 1, sections: sections.slice(0, 1), last: false })).status).toBe(400)
    // Interrupted here: staff and learners read the revision there was, whole.
    expect((await json(await org.call(org.owner, `/materials/${id}`))).material).toMatchObject({ revision: 0, title: 'As it was' })
    for (const who of [org.owner, learner]) expect((await readAll(org, who, id, 0)).sections).toEqual(before.sections)
    expect((await readOf(org, org.owner, id, 1)).status).toBe(404)
    // A new save of the revision replaces the interrupted one, whose batches no longer write.
    expect((await json(await saveMaterial(org, org.owner, id, { ...rewritten, sections: sections.slice(1) }, 0))).material).toMatchObject({ revision: 1, publishedRevision: 0 })
    expect(await json(await batch({ from: 1, sections: sections.slice(2, 3), last: true }), 409)).toEqual({ error: 'material_save_changed' })
    expect((await readAll(org, org.owner, id, 1)).sections).toEqual(sections.slice(1))
    expect((await readAll(org, learner, id, 0)).sections).toEqual(before.sections)
  })

  it('is not completed when a concurrent batch wrote something else at the same position', async () => {
    const org = await organization()
    const [collection, id] = [await org.collection(), newId()]
    const { sections: _sections, ...begun } = details(collection)
    const { save } = await json(await org.call(org.owner, `/materials/${id}`, 'PUT', { ...begun, revision: null }))
    const body = { save, from: 0, sections: [section('Written first')], last: false }
    const db = {
      prepare: env.DB.prepare.bind(env.DB),
      async batch(statements: D1PreparedStatement[]) {
        expect(await json(await org.call(org.owner, `/materials/${id}/sections`, 'PUT', body))).toEqual({ written: 1 })
        return env.DB.batch(statements)
      },
    } as D1Database
    const repository = new MaterialRepository({ db, organization: org.id, session: await sessionDigestOf(org.owner) })
    expect(await repository.writeSections(id, { ...body, last: true, sections: [{ ...body.sections[0]!, text: 'Changed on replay' }] })).toBe('changed')
    expect(await env.DB.prepare('SELECT draft, pending_save AS save FROM materials WHERE id = ?').bind(id).first()).toEqual({ draft: null, save })
  })

  it('of a save left unfinished goes once its window has passed, and what was saved before stays', async () => {
    const org = await organization()
    const [collection, fresh, kept] = [await org.collection(), newId(), newId()]
    await expectStatus(saveMaterial(org, org.owner, kept, details(collection), null), 200)
    for (const [id, revision] of [[fresh, null], [kept, 0]] as const) {
      const { sections: _sections, ...begun } = details(collection, { title: 'Never finished' })
      const { save } = await json(await org.call(org.owner, `/materials/${id}`, 'PUT', { ...begun, revision }))
      await expectStatus(org.call(org.owner, `/materials/${id}/sections`, 'PUT', { save, from: 0, sections: longSections(1, 100), last: false }), 200)
    }
    const listed = async () => (await json(await org.call(org.owner, `/collections/${collection}/materials`))).items.map((material: ManagedMaterial) => material.id)
    const rows = (id: string) => count('SELECT COUNT(*) AS count FROM material_sections WHERE material_id = ?', id)
    expect(await listed()).toEqual([kept])
    await removeUnfinishedSaves(env.DB)
    expect([await rows(fresh), await rows(kept)]).toEqual([1, 2])
    await afterWindow(() => removeUnfinishedSaves(env.DB))
    expect([await rows(fresh), await rows(kept)]).toEqual([0, 1])
    expect(await count('SELECT COUNT(*) AS count FROM resources WHERE id = ?', fresh)).toBe(0)
    expect(await listed()).toEqual([kept])
  })
})

describe('originals', () => {
  it('sent in parts are stored, a failed part sent again, by whoever may write there', async () => {
    const org = await organization()
    const [collection, elsewhere] = [await org.collection(), await org.collection()]
    const author = await org.member('author')
    await org.give(author.id, 'author', elsewhere)
    const file = largePdf(2 * materialFileLimits.partBytes + 1024)
    const key = newId()
    const path = fileAt(org, collection, key)
    const parts = partRequests(path, org.owner.cookie)
    // A file that fits one request goes in one; one larger than the organization keeps is refused by name before anything starts.
    expect((await parts.begin(pdfFile())).status).toBe(400)
    expect(await json(await call(`${path}/uploads`, { cookie: org.owner.cookie, method: 'POST', body: { name: 'Huge.pdf', type: 'application/pdf', bytes: siteLimitDefaults.uploadBytes + 1 } }), 413))
      .toEqual({ error: 'file_too_large', maxBytes: siteLimitDefaults.uploadBytes })
    for (let begun = 0; begun < 2; begun++) expect(await json(await parts.begin(file), 201)).toEqual({ parts: 3 })
    // The same key in another collection is not this upload, whoever asks.
    for (const cookie of [author.cookie, org.owner.cookie]) {
      const other = partRequests(fileAt(org, elsewhere, key), cookie)
      expect((await other.begin(file)).status).toBe(404)
      expect(await streamStatus(other.part(file, 1))).toBe(404)
      expect((await other.abort()).status).toBe(404)
    }
    await json(await parts.part(file, 1))
    expect(await streamStatus(call(`${path}/uploads/parts/2`, { cookie: org.owner.cookie, method: 'PUT', body: 'short' }))).toBe(400)
    expect(await streamStatus(parts.part(file, 4))).toBe(400)
    const sent = [await json(await parts.part(file, 1)), await json(await parts.part(file, 2)), await json(await parts.part(file, 3))]
    const { file: stored } = await json(await parts.complete(sent), 201)
    expect(stored).toEqual({ id: key, name: 'Large book.pdf', type: 'application/pdf', bytes: file.bytes.byteLength })
    expect((await env.FILES.head(`${org.id}/${key}`))?.size).toBe(file.bytes.byteLength)
    // A retried completion answers the stored file; the key takes no other upload.
    expect((await json(await parts.complete(sent), 201)).file).toEqual(stored)
    expect(await json(await parts.begin(file), 409)).toEqual({ error: 'stored_file_conflict' })
  })

  it('completed in R2 before the answer was lost are known by their upload\'s own tag', async () => {
    const org = await organization()
    const collection = await org.collection()
    const file = largePdf(materialFileLimits.partBytes + 1)
    const begun = async () => {
      const key = newId()
      const parts = partRequests(fileAt(org, collection, key), org.owner.cookie)
      await json(await parts.begin(file), 201)
      return { key, parts, sent: [await json(await parts.part(file, 1)), await json(await parts.part(file, 2))] }
    }
    const [retried, replaced] = [await begun(), await begun()]
    const uploadId = await env.DB.prepare('SELECT upload_id AS id FROM stored_file_uploads WHERE key = ?').bind(retried.key).first<string>('id')
    await env.FILES.resumeMultipartUpload(`${org.id}/${retried.key}`, uploadId!).complete(retried.sent)
    expect((await json(await retried.parts.complete(retried.sent), 201)).file).toMatchObject({ id: retried.key, bytes: file.bytes.byteLength })
    // Other bytes under the key are not the upload's.
    await env.FILES.put(`${org.id}/${replaced.key}`, file.bytes.slice())
    await sql('UPDATE stored_file_uploads SET upload_id = ? WHERE key = ?', newId(), replaced.key)
    expect((await replaced.parts.complete(replaced.sent)).status).toBe(400)
  })

  it('left unfinished or unnamed are dropped once their window has passed', async () => {
    const org = await organization()
    const collection = await org.collection()
    const upload = async () => (await json(await uploadOriginal(fileAt(org, collection, newId()), org.owner.cookie, pdfFile()), 201)).file.id as string
    const [named, loose, left, dropped] = [await upload(), await upload(), newId(), newId()]
    await expectStatus(saveMaterial(org, org.owner, newId(), details(collection, { file: named }), null), 200)
    const file = largePdf(materialFileLimits.partBytes + 1)
    for (const key of [left, dropped]) await expectStatus(partRequests(fileAt(org, collection, key), org.owner.cookie).begin(file), 201)
    await expectStatus(partRequests(fileAt(org, collection, dropped), org.owner.cookie).abort(), 204)
    const uploads = () => count('SELECT COUNT(*) AS count FROM stored_file_uploads WHERE organization_id = ?', org.id)
    const kept = async () => (await env.FILES.list({ prefix: org.id })).objects.map(object => object.key.split('/')[1]).sort()
    expect(await uploads()).toBe(1)
    await removeUnusedFiles(env)
    expect(await kept()).toEqual([named, loose].sort())
    await afterWindow(() => removeUnusedFiles(env))
    expect(await kept()).toEqual([named])
    expect([await uploads(), await count('SELECT COUNT(*) AS count FROM material_files WHERE organization_id = ?', org.id)]).toEqual([0, 1])
  })
})
