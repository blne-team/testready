import { seedModelProfile, spendAllowance, withoutCapability } from './helpers/ai'
import { env } from 'cloudflare:workers'
import { createExecutionContext } from 'cloudflare:test'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import {
  aiUsageEstimate, dayMs, learningLimits, materialFileLimits, materialFormatOf, materialLimits, materialSectionLimits, materialTranscriptLimits,
  minuteMs, newId, pageLimits, siteLimitDefaults, storedFileLimits, type LessonObject,
} from '@testready/shared'
import app from '../src/app'
import { MaterialRepository } from '../src/management/material-repository'
import { removeUnfinishedSaves } from '../src/catalog/materials'
import { removeUnusedFiles } from '../src/learning/stored-file-uses'
import { api, call, expectStatus, json, manage, openCitation, origin, streamStatus } from './helpers/api'
import { toolCall, toolResults, userInput } from './helpers/completion'
import { exportedRecords } from './helpers/export'
import { fishAudioDouble, transcript } from './helpers/fish-audio'
import { count, grant, group, ownQuotas, publishedPractice, question, scopeOf, signedIn, sql, unique, type TestAccount } from './helpers/fixtures'
import { learningFixture, sourceText, prepareNarration } from './helpers/learning'
import {
  addOwnMaterial, longSections, partRequests, saveMaterial, sha256Of, speechClip, transcriptRound, uploadInParts, uploadOriginal,
  type MaterialInput, type OriginalFile,
} from './helpers/materials'
import { askTutor } from './helpers/tutor'
import { sampleLesson, lessonSave } from './helpers/lessons'
import { modelProvider } from './helpers/model-provider'

beforeAll(() => seedModelProfile('openai/gpt-4o', 'openrouter'))

const pdf = (marker = 'document') => new TextEncoder().encode(`%PDF-1.4\n% ${marker}\n%%EOF\n`)
/** A Word document's first bytes: a ZIP archive, as every Office Open XML file is. */
const docx = new TextEncoder().encode('PK\x03\x04 word/document.xml')
const mp3 = new Uint8Array([0x49, 0x44, 0x33, 0x04, 0, 0, 0, 0, 0, 0, 0, 0])
const pageOne = 'Page one explains windingpagealpha turns.'
const pageTwo = 'Page two checks the windingpagebeta count.'

const collectionFile = (collection: string, key: string) => `${api}/manager/collections/${collection}/material-files/${key}`
const materialAt = (id: string, revision: number, from?: number) => `${api}/catalog/materials/${id}/revisions/${revision}${from === undefined ? '' : `?from=${from}`}`
/** The media type of a format, named by its file extension. */
const typeOf = (extension: string) => materialFormatOf(`file.${extension}`)!.type
const pdfFile = (marker?: string) => ({ bytes: pdf(marker), name: 'Winding pages.pdf', type: typeOf('pdf') })
const docxFile = { bytes: docx, name: 'Workbook.docx', type: typeOf('docx') }
/** A presentation's original: what its upload checks is its first bytes, a zip archive's. */
const pptxFile = { bytes: docx, name: 'Windings.pptx', type: typeOf('pptx') }
const audioFile = { bytes: mp3, name: 'Lecture.mp3', type: typeOf('mp3') }
/** A PDF of `bytes`, every byte past its header a space. */
const largePdf = (bytes: number): OriginalFile => {
  const file = new Uint8Array(bytes).fill(0x20)
  file.set(pdf())
  return { bytes: file, name: 'Large book.pdf', type: typeOf('pdf') }
}

/** The stored files no claim names. */
async function unclaimedFiles() {
  const { results } = await env.DB.prepare('SELECT key FROM stored_files').all<{ key: string }>()
  const claimed = new Set(results.map(row => row.key))
  return (await env.FILES.list()).objects.map(object => object.key).filter(key => !claimed.has(key))
}

/** Runs `task` once the claim window of everything stored so far has passed. */
async function afterWindow(task: () => Promise<unknown>) {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(Date.now() + storedFileLimits.claimMs + 1)
  try {
    await task()
  } finally {
    vi.useRealTimers()
  }
}
const sweepAfterWindow = () => afterWindow(() => removeUnusedFiles(env))

/** Every section of material `id` at `revision`, read page by page as a reader does; and the pages it took. */
async function readAll(cookie: string, id: string, revision: number) {
  const sections = []
  let pages = 0
  let material
  for (let from: number | null = 0; from !== null; pages++) {
    const read = await json(await call(materialAt(id, revision, from), { cookie }))
    material = read.material
    sections.push(...read.sections)
    from = read.next
  }
  return { material, sections, pages }
}

/** A two-page collection material that keeps its PDF, its sections naming their pages; published unless told otherwise. */
async function pdfMaterial(staff: TestAccount, collectionId: string, { publish = true, title = 'Winding pages', unpaged = false } = {}) {
  const id = newId()
  const { file } = await json(await uploadOriginal(collectionFile(collectionId, newId()), staff.cookie, pdfFile()), 201)
  const sections = [
    // With `unpaged`, the first section names no page, so a viewer shows it on the first.
    { id: newId(), locator: 'Page 1', text: pageOne, format: 'plain' as const, ...!unpaged && { page: 1 } },
    { id: newId(), locator: 'Page 2', text: pageTwo, page: 2, format: 'plain' as const },
  ]
  const input: MaterialInput = { collectionId, title, edition: '', sourceUrl: '', bankSlugs: [], sections, file: file.id }
  await expectStatus(saveMaterial(staff.cookie, id, input, null), 200)
  if (publish) await expectStatus(manage(staff.cookie, `/materials/${id}`, 'PATCH', { action: 'publish', revision: 0 }), 200)
  return { id, sections, file, input, revision: 0 }
}

/** The learning fixture, published, with the reader keeping their own work in it. */
async function ownWorkFixture() {
  const fixture = await learningFixture()
  await fixture.publishAll()
  await grant(fixture.reader.id, 'learning.boards')
  const mine = (path: string, method?: string, body?: unknown) => call(path, { cookie: fixture.reader.cookie, method, body })
  const ownFile = (key: string) => `${fixture.learningPath}/material-files/${key}`
  /** Adds the reader's own material with `sections` (locator, text) and the original `file`, if any. */
  async function addOwn(title: string, sections: [string, string][], file: string | null = null) {
    const id = newId()
    const body = { title, sections: sections.map(([locator, text]) => ({ id: newId(), locator, text, format: 'plain' as const })), file }
    const { material } = await json(await addOwnMaterial(fixture.reader.cookie, fixture.learningPath, id, body))
    return { id, body, material }
  }
  return { ...fixture, mine, ownFile, addOwn }
}

describe('collection materials', () => {
  it('keep an original with the draft, serve it to staff and, once published, to the collection\'s readers', async () => {
    const { staff, reader, peer, sourceCollection } = await learningFixture()
    const key = newId()
    // Only the collection's staff upload; a learner is refused and staff scoped to another collection find nothing.
    expect((await uploadOriginal(collectionFile(sourceCollection, key), reader.cookie, pdfFile())).status).toBe(403)
    const scoped = await signedIn('scoped-editor', { role: 'manager' })
    const elsewhere = await publishedPractice(staff.cookie, [question()], { title: 'Another collection' })
    await env.DB.batch(['content.read', 'content.write'].map(permission => env.DB.prepare(
      'INSERT INTO collection_management_grants (user_id, collection_id, permission) VALUES (?, ?, ?)').bind(scoped.id, elsewhere.collection, permission)))
    expect((await uploadOriginal(collectionFile(sourceCollection, key), scoped.cookie, pdfFile())).status).toBe(404)

    // A file of a material format, whose bytes start as the format does and match the SHA-256 the browser declares.
    const refused = (file: OriginalFile, sha256?: string) => uploadOriginal(collectionFile(sourceCollection, newId()), staff.cookie, file, sha256)
    expect((await refused({ ...pdfFile(), bytes: new TextEncoder().encode('not a pdf') })).status).toBe(400)
    expect((await refused({ ...pdfFile(), type: 'application/octet-stream' })).status).toBe(400)
    expect((await refused({ ...docxFile, bytes: pdf() })).status).toBe(400)
    expect((await refused(pdfFile(), await sha256Of(pdf('other')))).status).toBe(400)
    expect(await json(await refused({ ...pdfFile(), name: `${'n'.repeat(materialLimits.fileName)}.pdf` }), 400)).toEqual({ error: 'material_file_name_too_long' })
    expect(await unclaimedFiles()).toEqual([])

    const { file } = await json(await uploadOriginal(collectionFile(sourceCollection, key), staff.cookie, pdfFile('first')), 201)
    expect(file).toEqual({ id: key, name: 'Winding pages.pdf', type: 'application/pdf', bytes: pdf('first').byteLength })
    // The original is claimed for its collection in the request that stored it; a retry of the same bytes is the same file.
    expect(await env.DB.prepare(`SELECT f.kind, m.collection_id AS collection FROM stored_files f JOIN material_files m ON m.id = f.key
      WHERE f.key = ?`).bind(key).first()).toEqual({ kind: 'material_file', collection: sourceCollection })
    await expectStatus(uploadOriginal(collectionFile(sourceCollection, key), staff.cookie, pdfFile('first')), 201)
    expect(await json(await uploadOriginal(collectionFile(sourceCollection, key), staff.cookie, pdfFile('other')), 409)).toEqual({ error: 'stored_file_conflict' })
    expect((await uploadOriginal(collectionFile(elsewhere.collection, key), staff.cookie, pdfFile('first'))).status).toBe(404)

    // A draft names an original of its own collection only.
    const id = newId()
    const sections = [{ id: newId(), locator: 'Page 1', text: pageOne, page: 1, format: 'plain' as const }, { id: newId(), locator: 'Page 2', text: pageTwo, page: 2, format: 'plain' as const }]
    const input = { collectionId: sourceCollection, title: 'Winding pages', edition: '', sourceUrl: '', bankSlugs: [], sections }
    const foreign = await json(await uploadOriginal(collectionFile(elsewhere.collection, newId()), staff.cookie, pdfFile()), 201)
    expect((await saveMaterial(staff.cookie, id, { ...input, file: foreign.file.id }, null)).status).toBe(409)
    expect((await saveMaterial(staff.cookie, id, { ...input, file: newId() }, null)).status).toBe(409)
    const { material: saved } = await json(await saveMaterial(staff.cookie, id, { ...input, file: key }, null))
    expect(saved).toMatchObject({ id, revision: 0, publishedRevision: null, title: 'Winding pages' })
    expect((await json(await manage(staff.cookie, `/materials/${id}`))).material).toMatchObject({ id, revision: 0, file })

    // Staff read the draft and its original at its revision; readers wait for the publication.
    const { collectionId: _collection, sections: _sections, ...details } = input
    expect(await json(await call(materialAt(id, 0), { cookie: staff.cookie }))).toEqual({ material: { ...details, id, revision: 0, own: false, file }, sections, next: null })
    const draft = await call(`${materialAt(id, 0)}/file`, { cookie: staff.cookie })
    expect(draft.headers.get('Content-Type')).toBe('application/pdf')
    expect(new TextDecoder().decode(await draft.arrayBuffer())).toContain('first')
    expect((await call(materialAt(id, 0), { cookie: reader.cookie })).status).toBe(404)
    expect(await streamStatus(call(`${materialAt(id, 0)}/file`, { cookie: reader.cookie }))).toBe(404)
    expect((await call(materialAt(id, 0), { cookie: scoped.cookie })).status).toBe(404)

    await expectStatus(manage(staff.cookie, `/materials/${id}`, 'PATCH', { action: 'publish', revision: 0 }), 200)
    expect(await json(await call(materialAt(id, 0), { cookie: reader.cookie }))).toMatchObject({ material: { own: false, file }, sections })
    const whole = await call(`${materialAt(id, 0)}/file`, { cookie: reader.cookie })
    expect(whole.status).toBe(200)
    // A collection's original never changes under its key, so the reader's browser may keep it; a PDF is shown in place.
    expect(whole.headers.get('Cache-Control')).toBe(`private, max-age=${storedFileLimits.cacheSeconds}, immutable`)
    expect(whole.headers.get('X-Content-Type-Options')).toBe('nosniff')
    expect(whole.headers.get('Content-Disposition')).toBeNull()
    await whole.arrayBuffer()
    const part = await call(`${materialAt(id, 0)}/file`, { cookie: reader.cookie, headers: { Range: 'bytes=0-3' } })
    expect([part.status, part.headers.get('Content-Range')]).toEqual([206, `bytes 0-3/${file.bytes}`])
    expect(new TextDecoder().decode(await part.arrayBuffer())).toBe('%PDF')
    expect((await call(materialAt(id, 0), { cookie: peer.cookie })).status).toBe(404)
    expect(await streamStatus(call(`${materialAt(id, 0)}/file`, { cookie: (await signedIn('no-learning')).cookie }))).toBe(404)

    // A new draft revision without its original publishes without it; readers keep reading the published revision only.
    await expectStatus(saveMaterial(staff.cookie, id, { ...input, file: null }, 0), 200)
    expect((await call(materialAt(id, 1), { cookie: reader.cookie })).status).toBe(404)
    await expectStatus(call(materialAt(id, 0), { cookie: reader.cookie }), 200)
    await expectStatus(manage(staff.cookie, `/materials/${id}`, 'PATCH', { action: 'publish', revision: 1 }), 200)
    expect((await json(await call(materialAt(id, 1), { cookie: reader.cookie }))).material.file).toBeNull()
    expect(await streamStatus(call(`${materialAt(id, 1)}/file`, { cookie: reader.cookie }))).toBe(404)
    expect((await call(materialAt(id, 0), { cookie: reader.cookie })).status).toBe(404)
    // The revision nothing holds any more is gone with its passages.
    expect(await count('SELECT COUNT(*) AS count FROM material_sections WHERE material_id = ? AND revision = 0', id)).toBe(0)
    expect(await count('SELECT COUNT(*) AS count FROM material_passages WHERE material_id = ? AND revision = 0', id)).toBe(0)
  })

  it('save an original of a text format to be downloaded rather than shown', async () => {
    const { staff, sourceCollection } = await learningFixture()
    const key = newId()
    await json(await uploadOriginal(collectionFile(sourceCollection, key), staff.cookie, docxFile), 201)
    const id = newId()
    await expectStatus(saveMaterial(staff.cookie, id, { collectionId: sourceCollection, title: 'Workbook', edition: '', sourceUrl: '',
      bankSlugs: [], sections: [{ id: newId(), locator: 'Introduction', text: 'Workbook text.', format: 'plain' as const }], file: key }, null), 200)
    const served = await call(`${materialAt(id, 0)}/file`, { cookie: staff.cookie })
    expect(served.headers.get('Content-Type')).toBe(typeOf('docx'))
    expect(served.headers.get('Content-Disposition')).toBe(`attachment; filename*=UTF-8''Workbook.docx`)
    expect(served.headers.get('X-Content-Type-Options')).toBe('nosniff')
    await served.arrayBuffer()
  })

  it('reach a collection preview member as a preview item only', async () => {
    const { sourceCollection, materialId } = await learningFixture()
    const visitor = await signedIn('material-visitor', { permissions: ['learning.view'] })
    const visitors = await group(unique('Material visitors'), [], [visitor.id])
    await sql('INSERT INTO collection_preview_groups (collection_id, group_id) VALUES (?, ?)', sourceCollection, visitors)
    expect((await call(materialAt(materialId, 0), { cookie: visitor.cookie })).status).toBe(404)
    await sql("INSERT INTO collection_preview_items (collection_id, kind, item_id) VALUES (?, 'material', ?)", sourceCollection, materialId)
    expect((await json(await call(materialAt(materialId, 0), { cookie: visitor.cookie }))).material).toMatchObject({ id: materialId, own: false })
  })
})

describe('material text of any size', () => {
  it('does not return unpublished sections from D1 to an unauthorized material reader', async () => {
    const { staff, reader, sourceCollection } = await learningFixture()
    const id = newId()
    const [section] = longSections(1, 500, 'Private draft')
    await json(await saveMaterial(staff.cookie, id, {
      collectionId: sourceCollection, title: 'Private draft', edition: '', sourceUrl: '', bankSlugs: [], sections: [section!], file: null,
    }, null))
    const returned: unknown[][] = []
    const db = {
      prepare: env.DB.prepare.bind(env.DB),
      async batch(statements: D1PreparedStatement[]) {
        const rows = await env.DB.batch(statements)
        returned.push(...rows.map(row => row.results))
        return rows
      },
    } as D1Database
    const read = (cookie: string) => app.fetch(new Request(`${origin}${materialAt(id, 0)}`, { headers: { Cookie: cookie } }),
      { ...env, DB: db }, createExecutionContext())
    expect((await read(reader.cookie)).status).toBe(404)
    expect(returned.flat()).not.toContainEqual(expect.objectContaining({ id: section!.id }))
    returned.length = 0
    expect((await json(await read(staff.cookie))).sections).toEqual([section])
    expect(returned.flat()).toContainEqual(expect.objectContaining({ id: section!.id }))
  })

  it('saves a material of a million characters in batches, read and searched page by page', async () => {
    const { staff, sourceCollection } = await learningFixture()
    const id = newId()
    const sections = longSections(64, 15_625, 'Book chapter')
    expect(sections.reduce((sum, section) => sum + section.text.length, 0)).toBeGreaterThanOrEqual(999_000)
    const input: MaterialInput = { collectionId: sourceCollection, title: 'Whole book', edition: 'First', sourceUrl: '', bankSlugs: [], sections, file: null }
    const { material } = await json(await saveMaterial(staff.cookie, id, input, null))
    expect(material).toMatchObject({ id, revision: 0, publishedRevision: null })
    const read = await readAll(staff.cookie, id, 0)
    expect(read.sections).toEqual(sections)
    const first = await json(await call(materialAt(id, 0), { cookie: staff.cookie }))
    // The byte-page helper lets the final section start within the byte budget.
    const bytes = first.sections.map(({ text, locator }: { text: string; locator: string }) => new TextEncoder().encode(text + locator).length)
    expect(bytes.slice(0, -1).reduce((total: number, size: number) => total + size, 0)).toBeLessThan(pageLimits.materialBytes)
    expect(first.next).toBe(first.sections.length)
    expect(read.pages).toBeGreaterThan(1)
    // Publishing is a pointer to the revision, whose passages were written with its batches.
    await expectStatus(manage(staff.cookie, `/materials/${id}`, 'PATCH', { action: 'publish', revision: 0 }), 200)
    expect(await count('SELECT COUNT(*) AS count FROM material_passages WHERE material_id = ? AND revision = 0', id)).toBeGreaterThan(800)
    const found = await env.DB.prepare(`SELECT s.locator FROM material_passages s JOIN material_search ON material_search.rowid = s.rowid
      WHERE s.material_id = ? AND material_search MATCH ?`).bind(id, '"sectionword63"').all<{ locator: string }>()
    expect(found.results.map(row => row.locator)).toContain('Book chapter 64')
  })

  it('saves a draft\'s details alone, keeping its sections and their search, but not with another title', async () => {
    const { staff, sourceCollection } = await learningFixture()
    const id = newId()
    const sections = longSections(3, 2_000, 'Kept chapter')
    const input: MaterialInput = { collectionId: sourceCollection, title: 'Kept book', edition: 'First', sourceUrl: '', bankSlugs: [], sections, file: null }
    await json(await saveMaterial(staff.cookie, id, input, null))
    const { sections: _sections, ...details } = input
    const keep = (revision: number, changes: Partial<MaterialInput> = {}) =>
      manage(staff.cookie, `/materials/${id}`, 'PUT', { ...details, ...changes, revision, keepSections: true })
    // One request saves the details and answers the material; its sections and passages are the revision's now.
    const { material } = await json(await keep(0, { sourceUrl: 'https://example.org/kept' }))
    expect(material).toMatchObject({ id, revision: 1, title: 'Kept book' })
    expect((await readAll(staff.cookie, id, 1)).sections).toEqual(sections)
    expect(await count('SELECT COUNT(*) AS count FROM material_passages WHERE material_id = ? AND revision = 1', id)).toBeGreaterThan(0)
    expect(await count('SELECT COUNT(*) AS count FROM material_sections WHERE material_id = ? AND revision = 0', id)).toBe(0)
    await expectStatus(manage(staff.cookie, `/materials/${id}`, 'PATCH', { action: 'publish', revision: 1 }), 200)
    const found = await env.DB.prepare(`SELECT s.locator FROM material_passages s JOIN material_search ON material_search.rowid = s.rowid
      WHERE s.material_id = ? AND s.revision = 1 AND material_search MATCH ?`).bind(id, '"sectionword2"').all<{ locator: string }>()
    expect(found.results.map(row => row.locator)).toContain('Kept chapter 3')
    // A title or edition is in every passage's search terms: changing one sends the sections again. A stale revision, or
    // a new material, keeps nothing.
    await json(await keep(1, { title: 'Renamed book' }), 409)
    await json(await keep(1, { edition: 'Second' }), 409)
    await json(await keep(0), 409)
    await json(await manage(staff.cookie, `/materials/${newId()}`, 'PUT', { ...details, revision: null, keepSections: true }), 400)
    expect(await count("SELECT COUNT(*) AS count FROM manager_audit WHERE action = 'material.updated' AND target_id = ?", id)).toBe(1)
  })

  it('keeps each section\'s format, and searches a Markdown section by its words, not its markup', async () => {
    const { staff, sourceCollection } = await learningFixture()
    const id = newId()
    const sections = [
      { id: newId(), locator: 'Ratios', text: '| Quantity | Primary |\n| --- | --- |\n| Turns | $N_p$ |\n\n$$\\frac{V_p}{V_s} = \\left(\\frac{N_p}{N_s}\\right)$$ [Notes](https://example.org/windings)', format: 'markdown' as const },
      { id: newId(), locator: 'Page 1', text: '1. Charge is *conserved*.', format: 'plain' as const },
    ]
    await json(await saveMaterial(staff.cookie, id, { collectionId: sourceCollection, title: 'Formats', edition: '', sourceUrl: '', bankSlugs: [], sections, file: null }, null))
    expect((await readAll(staff.cookie, id, 0)).sections).toEqual(sections)
    const terms = await env.DB.prepare('SELECT terms FROM material_passages WHERE material_id = ? ORDER BY position').bind(id).all<{ terms: string }>()
    const [markdown, plain] = terms.results.map(row => row.terms.split(' '))
    expect(markdown).toEqual(expect.arrayContaining(['quantity', 'primary', 'turns', 'n_p', 'v_p', 'notes']))
    for (const markup of ['frac', 'left', 'right', 'https', 'example', 'org']) expect(markdown).not.toContain(markup)
    expect(plain).toEqual(expect.arrayContaining(['1', 'charge', 'conserved']))
  })

  it('keeps a 300-page PDF\'s sections, each on its page, with no cap on its pages', async () => {
    const { staff, sourceCollection } = await learningFixture()
    const { file } = await json(await uploadOriginal(collectionFile(sourceCollection, newId()), staff.cookie, pdfFile()), 201)
    const id = newId()
    const sections = longSections(300, 1800, 'Page').map((section, index) => ({ ...section, page: index + 1 }))
    await json(await saveMaterial(staff.cookie, id, { collectionId: sourceCollection, title: 'Long manual', edition: '', sourceUrl: '', bankSlugs: [], sections, file: file.id }, null))
    const { sections: read } = await readAll(staff.cookie, id, 0)
    expect(read.map(section => section.page)).toEqual(Array.from({ length: 300 }, (_, index) => index + 1))
  })

  it('keeps every heading of a flat-headed document as its own section', async () => {
    const { reader, learningPath, addOwn } = await ownWorkFixture()
    const headings = Array.from({ length: 500 }, (_, index) => [`Heading ${index + 1}`, `Text under heading ${index + 1}.`] as [string, string])
    const { id } = await addOwn('Flat notes', headings)
    const read = await readAll(reader.cookie, id, 0)
    expect(read.sections.map(section => section.locator)).toEqual(headings.map(([locator]) => locator))
    expect(read.pages).toBe(Math.ceil(500 / pageLimits.materialSections))
    expect((await json(await call(learningPath, { cookie: reader.cookie }))).learning.materials).toContainEqual(expect.objectContaining({ id, title: 'Flat notes' }))
  })

  it('links a material across many released sets, checking every link and refusing duplicates', async () => {
    const { staff, sourceCollection } = await learningFixture()
    const bankSlugs = Array.from({ length: 500 }, () => newId())
    await sql(`INSERT INTO catalog_releases (collection_id, slug, version, title)
      SELECT ?, value, 1, 'Practice' FROM json_each(?)`, sourceCollection, JSON.stringify(bankSlugs))
    const id = newId()
    const input: MaterialInput = { collectionId: sourceCollection, title: 'Handbook', edition: '', sourceUrl: '', bankSlugs, file: null,
      sections: [{ id: newId(), locator: '', text: 'Text.', format: 'plain' }] }
    await expectStatus(saveMaterial(staff.cookie, id, input, null), 200)
    expect((await json(await manage(staff.cookie, `/materials/${id}`))).material.bankSlugs).toEqual(bankSlugs)
    await expectStatus(saveMaterial(staff.cookie, id, { ...input, bankSlugs: [...bankSlugs, bankSlugs[0]!] }, 0), 400)
    await expectStatus(saveMaterial(staff.cookie, id, { ...input, bankSlugs: [...bankSlugs, newId()] }, 0), 409)
  })

  it('refuses each limit with its own error, cutting nothing', async () => {
    const { staff, sourceCollection } = await learningFixture()
    const base: MaterialInput = { collectionId: sourceCollection, title: 'Limits', edition: '', sourceUrl: '', bankSlugs: [], file: null,
      sections: [{ id: newId(), locator: '', text: 'Text.', format: 'plain' as const }] }
    const refused = async (input: MaterialInput) => (await json(await saveMaterial(staff.cookie, newId(), input, null), 400)).error
    expect(await refused({ ...base, title: 't'.repeat(materialLimits.title + 1) })).toBe('material_title_too_long')
    expect(await refused({ ...base, edition: 'e'.repeat(materialLimits.edition + 1) })).toBe('material_edition_too_long')
    expect(await refused({ ...base, sections: [{ id: newId(), locator: 'l'.repeat(materialLimits.locator + 1), text: 'Text.', format: 'plain' as const }] })).toBe('material_locator_too_long')
    expect(await refused({ ...base, sections: [{ id: newId(), locator: '', text: 'x'.repeat(materialSectionLimits.batchChars + 1), format: 'plain' as const }] })).toBe('material_section_too_long')
    // The longest of each is kept whole.
    const id = newId()
    const longest = { ...base, title: 't'.repeat(materialLimits.title), edition: 'e'.repeat(materialLimits.edition),
      sections: [{ id: newId(), locator: 'l'.repeat(materialLimits.locator), text: 'x'.repeat(materialSectionLimits.batchChars), format: 'plain' as const }] }
    await json(await saveMaterial(staff.cookie, id, longest, null))
    expect(await json(await call(materialAt(id, 0), { cookie: staff.cookie }))).toMatchObject({
      material: { title: longest.title, edition: longest.edition }, sections: longest.sections,
    })
    // A batch past its limits is refused by name; the browser splits sections into batches that fit.
    const twoHalves = [0, 1].map(() => ({ id: newId(), locator: '', text: 'x'.repeat(materialSectionLimits.batchChars / 2 + 1), format: 'plain' as const }))
    const begun = newId()
    const { sections: _sections, ...details } = base
    const { save } = await json(await manage(staff.cookie, `/materials/${begun}`, 'PUT', { ...details, revision: null }))
    expect(await json(await call(`${api}/manager/materials/${begun}/sections`, { cookie: staff.cookie, method: 'PUT',
      body: { save, from: 0, sections: twoHalves, last: true } }), 400)).toEqual({ error: 'material_batch_too_large' })
    // A section names its text's format, one of those readers show.
    for (const format of [undefined, 'html']) {
      expect(await json(await call(`${api}/manager/materials/${begun}/sections`, { cookie: staff.cookie, method: 'PUT',
        body: { save, from: 0, sections: [{ id: newId(), locator: '', text: 'Text.', format }], last: true } }), 400)).toEqual({ error: 'invalid_request' })
    }
  })

  it('does not finish a material when a concurrent batch wrote different content at the same position', async () => {
    const { staff, sourceCollection } = await learningFixture()
    const id = newId()
    const path = `/materials/${id}`
    const { save } = await json(await manage(staff.cookie, path, 'PUT',
      { collectionId: sourceCollection, title: 'Concurrent draft', edition: '', sourceUrl: '', bankSlugs: [], file: null, revision: null }))
    const sections = [{ id: newId(), locator: 'First', text: 'Written first', format: 'plain' as const }]
    const body = { save, from: 0, sections, last: false }
    const db = {
      prepare: env.DB.prepare.bind(env.DB),
      async batch(statements: D1PreparedStatement[]) {
        expect(await json(await manage(staff.cookie, `${path}/sections`, 'PUT', body))).toEqual({ written: 1 })
        return env.DB.batch(statements)
      },
    } as D1Database
    const repository = new MaterialRepository(scopeOf(staff, db))
    const result = await repository.writeMaterialSections(id, { ...body, last: true, sections: [{ ...sections[0]!, text: 'Changed on replay' }] })
    expect(result).toBe('changed')
    expect(await env.DB.prepare('SELECT draft, pending_save FROM materials WHERE id = ?').bind(id).first()).toEqual({ draft: null, pending_save: save })
    expect(await env.DB.prepare('SELECT text FROM material_sections WHERE material_id = ?').bind(id).first('text')).toBe('Written first')
  })

  it('keeps the draft it had when a save is interrupted, and lets a new save replace it', async () => {
    const { staff, reader, sourceCollection, materialId } = await learningFixture()
    const path = `${api}/manager/materials/${materialId}`
    const before = await readAll(staff.cookie, materialId, 0)
    const details = { collectionId: sourceCollection, title: 'Rewritten reference', edition: '2027', sourceUrl: '', bankSlugs: [], file: null }
    const sections = longSections(4, materialSectionLimits.batchChars - 100, 'Part')
    const { revision, save } = await json(await manage(staff.cookie, `/materials/${materialId}`, 'PUT', { ...details, revision: 0 }))
    expect(revision).toBe(1)
    const batch = (body: object) => call(`${path}/sections`, { cookie: staff.cookie, method: 'PUT', body: { save, ...body } })
    expect(await json(await batch({ from: 0, sections: sections.slice(0, 1), last: false }))).toEqual({ written: 1 })
    // A replayed batch answers as it did; changed content at the same position is refused.
    expect(await json(await batch({ from: 0, sections: sections.slice(0, 1), last: false }))).toEqual({ written: 1 })
    const first = sections[0]!
    for (const changed of [{ text: 'different text' }, { locator: 'different locator' }, { page: 2 }, { format: 'markdown' }]) {
      expect(await json(await batch({ from: 0, sections: [{ ...first, ...changed }], last: false }), 409))
        .toEqual({ error: 'material_save_changed' })
    }
    expect(await json(await batch({ from: 2, sections: sections.slice(2, 3), last: false }), 409)).toEqual({ error: 'material_save_changed' })
    expect((await batch({ from: 1, sections: sections.slice(0, 1), last: false })).status).toBe(400)
    await json(await batch({ from: 1, sections: sections.slice(1, 2), last: false }))
    // Interrupted here: staff and readers read the revision there was, whole.
    expect((await json(await manage(staff.cookie, `/materials/${materialId}`))).material).toMatchObject({ revision: 0, title: 'Approved learner reference' })
    expect((await readAll(staff.cookie, materialId, 0)).sections).toEqual(before.sections)
    expect((await readAll(reader.cookie, materialId, 0)).sections).toEqual(before.sections)
    expect((await call(materialAt(materialId, 1), { cookie: staff.cookie })).status).toBe(404)

    // A new save of the revision replaces the interrupted one, whose batches no longer write.
    const { material } = await json(await saveMaterial(staff.cookie, materialId, { ...details, sections: sections.slice(1) }, 0))
    expect(material).toMatchObject({ revision: 1, publishedRevision: 0, title: 'Rewritten reference' })
    expect(await json(await batch({ from: 2, sections: sections.slice(2, 3), last: true }), 409)).toEqual({ error: 'material_save_changed' })
    expect((await readAll(staff.cookie, materialId, 1)).sections).toEqual(sections.slice(1))
    // The publication stays as it was until published again.
    expect((await readAll(reader.cookie, materialId, 0)).sections).toEqual(before.sections)
  })

  it('sweeps a save left unfinished past the claim window', async () => {
    const { staff, sourceCollection } = await learningFixture()
    const details = { collectionId: sourceCollection, title: 'Never finished', edition: '', sourceUrl: '', bankSlugs: [], file: null }
    const fresh = newId()
    const { save } = await json(await manage(staff.cookie, `/materials/${fresh}`, 'PUT', { ...details, revision: null }))
    await json(await call(`${api}/manager/materials/${fresh}/sections`, { cookie: staff.cookie, method: 'PUT',
      body: { save, from: 0, sections: longSections(1, 100), last: false } }))
    // A new material whose first save never completed is not listed, and goes whole with the sweep.
    expect((await json(await manage(staff.cookie, `/collections/${sourceCollection}/materials`))).materials.map((row: { id: string }) => row.id)).not.toContain(fresh)
    await removeUnfinishedSaves(env.DB)
    expect(await count('SELECT COUNT(*) AS count FROM materials WHERE id = ?', fresh)).toBe(1)
    await afterWindow(() => removeUnfinishedSaves(env.DB))
    expect(await count('SELECT COUNT(*) AS count FROM materials WHERE id = ?', fresh)).toBe(0)
    expect(await count('SELECT COUNT(*) AS count FROM material_sections WHERE material_id = ?', fresh)).toBe(0)
  })
})

describe('uploads in parts', () => {
  it('accepts a full list of part tags before looking up the upload', async () => {
    const { staff, sourceCollection } = await learningFixture()
    const missing = partRequests(collectionFile(sourceCollection, newId()), staff.cookie)
    const tags = Array.from({ length: materialFileLimits.maxParts }, (_, i) => ({ partNumber: i + 1, etag: 'a'.repeat(64) }))
    await expectStatus(missing.complete(tags), 404)
    await expectStatus(missing.complete([...tags, { partNumber: tags.length + 1, etag: 'extra' }]), 400)
  })


  it('store a large original in parts, a failed part sent again, and abort an upload left behind', async () => {
    const { staff, reader, sourceCollection } = await learningFixture()
    const file = largePdf(2 * materialFileLimits.partBytes + 1024)
    const key = newId()
    const path = collectionFile(sourceCollection, key)
    const parts = partRequests(path, staff.cookie)
    // A file that fits one request goes in one; one larger than the site keeps is refused by name before anything starts.
    expect((await parts.begin(pdfFile())).status).toBe(400)
    expect(await json(await parts.begin(largePdf(siteLimitDefaults.uploadBytes + 1)), 413))
      .toEqual({ error: 'file_too_large', maxBytes: siteLimitDefaults.uploadBytes })
    expect(await count('SELECT COUNT(*) AS count FROM stored_file_uploads')).toBe(0)
    expect((await partRequests(path, reader.cookie).begin(file)).status).toBe(403)

    expect(await json(await parts.begin(file), 201)).toEqual({ parts: 3 })
    // Beginning again is the same upload.
    expect(await json(await parts.begin(file), 201)).toEqual({ parts: 3 })
    const first = await json(await parts.part(file, 1))
    // A part sent again replaces itself; a part of the wrong size, or past the last, is refused.
    const again = await json(await parts.part(file, 1))
    expect(again.partNumber).toBe(1)
    expect((await call(`${path}/uploads/parts/2`, { cookie: staff.cookie, method: 'PUT', body: 'short' })).status).toBe(400)
    expect((await parts.part(file, 4)).status).toBe(400)
    const rest = [await json(await parts.part(file, 2)), await json(await parts.part(file, 3))]
    expect(first.partNumber).toBe(1)
    const { file: stored } = await json(await parts.complete([again, ...rest]), 201)
    expect(stored).toEqual({ id: key, name: 'Large book.pdf', type: typeOf('pdf'), bytes: file.bytes.byteLength })
    expect((await env.FILES.head(key))?.size).toBe(file.bytes.byteLength)
    expect(await count('SELECT COUNT(*) AS count FROM material_files WHERE id = ? AND collection_id = ?', key, sourceCollection)).toBe(1)
    // A retried completion answers the stored file; the key takes no other upload.
    expect((await json(await parts.complete([again, ...rest]), 201)).file).toEqual(stored)
    expect(await json(await parts.begin(file), 409)).toEqual({ error: 'stored_file_conflict' })

    // A completion retried after R2 completed the upload knows its object by the upload's own tag; an object of other
    // bytes under the key is not the upload's.
    const retried = newId()
    const retry = partRequests(collectionFile(sourceCollection, retried), staff.cookie)
    await json(await retry.begin(file), 201)
    const retriedParts = [await json(await retry.part(file, 1)), await json(await retry.part(file, 2)), await json(await retry.part(file, 3))]
    const { uploadId } = (await env.DB.prepare('SELECT upload_id AS uploadId FROM stored_file_uploads WHERE key = ?').bind(retried).first<{ uploadId: string }>())!
    await env.FILES.resumeMultipartUpload(retried, uploadId).complete(retriedParts)
    expect((await json(await retry.complete(retriedParts), 201)).file).toMatchObject({ id: retried, bytes: file.bytes.byteLength })
    const replaced = newId()
    const other = partRequests(collectionFile(sourceCollection, replaced), staff.cookie)
    await json(await other.begin(file), 201)
    const otherParts = [await json(await other.part(file, 1)), await json(await other.part(file, 2)), await json(await other.part(file, 3))]
    await env.FILES.put(replaced, file.bytes.slice())
    await env.DB.prepare('UPDATE stored_file_uploads SET upload_id = ? WHERE key = ?').bind(newId(), replaced).run()
    expect((await other.complete(otherParts)).status).toBe(400)
    await env.FILES.delete(replaced)

    // An upload abandoned is aborted with its parts, and its key is free again.
    const dropped = newId()
    const abandoned = partRequests(collectionFile(sourceCollection, dropped), staff.cookie)
    await json(await abandoned.begin(file), 201)
    await json(await abandoned.part(file, 1))
    await expectStatus(abandoned.abort(), 204)
    expect(await count('SELECT COUNT(*) AS count FROM stored_file_uploads WHERE key = ?', dropped)).toBe(0)
    expect((await abandoned.part(file, 2)).status).toBe(404)
    // One left unfinished past the claim window is aborted by the sweep.
    const left = newId()
    await json(await partRequests(collectionFile(sourceCollection, left), staff.cookie).begin(file), 201)
    await sweepAfterWindow()
    expect(await count('SELECT COUNT(*) AS count FROM stored_file_uploads WHERE key = ?', left)).toBe(0)
    // An upload R2 no longer knows fails its abort without stopping the sweep, which ends its record too.
    expect(await count('SELECT COUNT(*) AS count FROM stored_file_uploads WHERE key = ?', replaced)).toBe(0)
    expect(await env.FILES.head(left)).toBeNull()
  })

  it('upload a learner\'s own large original within their room', async () => {
    const { reader, ownFile, learningPath, addOwn } = await ownWorkFixture()
    const file = largePdf(materialFileLimits.partBytes + 1)
    const { file: stored } = await uploadInParts(ownFile(newId()), reader.cookie, file)
    expect(stored).toMatchObject({ bytes: file.bytes.byteLength })
    const { material } = await addOwn('Large notes', [['Page 1', 'Large notes text.']], stored.id)
    expect(material).toEqual({ id: expect.any(String), title: 'Large notes', file: stored })
    expect((await json(await call(learningPath, { cookie: reader.cookie }))).learning.materials).toContainEqual(material)
  })
})

describe('own materials', () => {
  it('keep a learner\'s original private to them, never kept by the browser', async () => {
    const { reader, peer, staff, ownFile, mine, addOwn, learningPath, learningId, admit } = await ownWorkFixture()
    const key = newId()
    // Adding their own work needs `learning.boards`.
    expect((await uploadOriginal(ownFile(key), peer.cookie, docxFile)).status).toBe(403)
    const { file } = await json(await uploadOriginal(ownFile(key), reader.cookie, docxFile), 201)
    expect(file).toEqual({ id: key, name: 'Workbook.docx', type: typeOf('docx'), bytes: docx.byteLength })
    expect(await env.DB.prepare(`SELECT f.kind, m.user_id AS owner, m.learning_id AS learning FROM stored_files f JOIN material_files m ON m.id = f.key
      WHERE f.key = ?`).bind(key).first()).toEqual({ kind: 'own_material_file', owner: reader.id, learning: learningId })
    // Another learner of the learning cannot take the key, nor name it in a material of their own.
    await grant(peer.id, 'learning.boards')
    await admit(peer)
    expect((await uploadOriginal(ownFile(key), peer.cookie, docxFile)).status).toBe(404)
    expect((await call(`${learningPath}/materials/${newId()}`, { cookie: peer.cookie, method: 'PUT', body: { title: 'Taken', file: key } })).status).toBe(404)

    const { id, body, material } = await addOwn('Workbook', [['Introduction', 'Ownwordsxyz in my workbook.'], ['Practice', 'Second part.']], key)
    expect(material).toEqual({ id, title: 'Workbook', file })
    expect((await json(await mine(learningPath))).learning.materials).toEqual([material])
    expect(await json(await mine(materialAt(id, 0)))).toEqual({
      material: { title: 'Workbook', id, revision: 0, own: true, edition: '', sourceUrl: '', bankSlugs: [], file }, sections: body.sections, next: null,
    })
    // An own material, once added, never changes.
    expect(await json(await mine(`${learningPath}/materials/${id}`, 'PUT', { title: 'Changed', file: null }), 409)).toEqual({ error: 'material_save_changed' })
    const served = await mine(`${materialAt(id, 0)}/file`)
    expect(served.status).toBe(200)
    expect(served.headers.get('Cache-Control')).toBe('private, no-store')
    expect(served.headers.get('X-Content-Type-Options')).toBe('nosniff')
    expect(served.headers.get('Content-Disposition')).toBe(`attachment; filename*=UTF-8''Workbook.docx`)
    await served.arrayBuffer()
    for (const cookie of [peer.cookie, staff.cookie]) {
      expect((await call(materialAt(id, 0), { cookie })).status).toBe(404)
      expect(await streamStatus(call(`${materialAt(id, 0)}/file`, { cookie }))).toBe(404)
    }
    // An own material has one revision, as added.
    expect((await mine(materialAt(id, 1))).status).toBe(404)

    // Removing it removes its text; its original goes with the sweep once nothing names it.
    expect((await call(`${learningPath}/materials/${id}`, { cookie: peer.cookie, method: 'DELETE' })).status).toBe(404)
    await expectStatus(mine(`${learningPath}/materials/${id}`, 'DELETE'), 204)
    expect((await mine(materialAt(id, 0))).status).toBe(404)
    expect(await count('SELECT COUNT(*) AS count FROM material_passages WHERE material_id = ?', id)).toBe(0)
    expect(await count('SELECT COUNT(*) AS count FROM material_sections WHERE material_id = ?', id)).toBe(0)
    await sweepAfterWindow()
    expect(await env.FILES.head(key)).toBeNull()
    expect(await count('SELECT COUNT(*) AS count FROM material_files WHERE id = ?', key)).toBe(0)
  })

  it('stay out of the learning until their last batch adds them', async () => {
    const { reader, learningPath, mine } = await ownWorkFixture()
    const id = newId()
    const { save, revision } = await json(await mine(`${learningPath}/materials/${id}`, 'PUT', { title: 'Half added', file: null }))
    expect(revision).toBe(0)
    expect(await json(await mine(`${learningPath}/materials/${id}/sections`, 'PUT', {
      save, from: 0, sections: longSections(1, 200), last: false,
    }))).toEqual({ written: 1 })
    expect((await json(await mine(learningPath))).learning.materials).toEqual([])
    expect((await mine(materialAt(id, 0))).status).toBe(404)
    const { material } = await json(await mine(`${learningPath}/materials/${id}/sections`, 'PUT', { save, from: 1, sections: longSections(1, 200), last: true }))
    expect(material).toEqual({ id, title: 'Half added', file: null })
    expect((await readAll(reader.cookie, id, 0)).sections).toHaveLength(2)
  })

  it('count their originals toward the learner\'s file quota and their text toward their text quota', async () => {
    const { reader, ownFile, learningId, learningPath, mine } = await ownWorkFixture()
    const quota = 1_000_000
    const textQuota = 20
    await ownQuotas(reader.id, { fileBytes: quota, textBytes: textQuota })
    // An original uploaded and not yet named by a material counts while it is within its claim window.
    const filler = newId()
    const kept = quota - 10
    await env.DB.batch([
      env.DB.prepare("INSERT INTO stored_files (key, kind, bytes, created_at) VALUES (?, 'own_material_file', ?, ?)").bind(filler, kept, Date.now()),
      env.DB.prepare("INSERT INTO material_files (id, user_id, learning_id, name, type) VALUES (?, ?, ?, 'Filler.txt', 'text/plain')")
        .bind(filler, reader.id, learningId),
    ])
    const key = newId()
    const full = { error: 'file_storage_limit', limit: quota, used: kept }
    expect(await json(await uploadOriginal(ownFile(key), reader.cookie, docxFile), 409)).toEqual(full)
    expect(await json(await partRequests(ownFile(key), reader.cookie).begin(largePdf(materialFileLimits.partBytes + 1)), 409)).toEqual(full)
    expect(await env.FILES.head(key)).toBeNull()

    // Sections count toward the text quota by their text's size in UTF-8, whatever files the learner keeps: a batch that
    // fits is written, one past the quota writes nothing.
    const id = newId()
    const { save } = await json(await mine(`${learningPath}/materials/${id}`, 'PUT', { title: 'Notes', file: null }))
    const section = (text: string) => ({ id: newId(), locator: 'Note', text, format: 'plain' as const })
    expect(await json(await mine(`${learningPath}/materials/${id}/sections`, 'PUT', { save, from: 0, sections: [section('界'.repeat(6))], last: false })))
      .toEqual({ written: 1 })
    expect(await json(await mine(`${learningPath}/materials/${id}/sections`, 'PUT', { save, from: 1, sections: [section('xxx')], last: true }), 409))
      .toEqual({ error: 'text_storage_limit', limit: textQuota, used: 18 })
    expect(await count('SELECT COUNT(*) AS count FROM material_sections WHERE material_id = ?', id)).toBe(1)
    const { material } = await json(await mine(`${learningPath}/materials/${id}/sections`, 'PUT', { save, from: 1, sections: [section('xx')], last: true }))
    expect(material).toEqual({ id, title: 'Notes', file: null })

    // Once its claim window has passed, an original no material names stops counting.
    await sql('UPDATE stored_files SET created_at = ? WHERE key = ?', Date.now() - storedFileLimits.claimMs - 1, filler)
    expect((await uploadOriginal(ownFile(key), reader.cookie, docxFile)).status).toBe(201)
  })

  it('are in the learner\'s export with their originals\' details, a record for each section', async () => {
    const { reader, ownFile, addOwn, learningId } = await ownWorkFixture()
    const { file } = await json(await uploadOriginal(ownFile(newId()), reader.cookie, pdfFile()), 201)
    const { id, body } = await addOwn('Exported notes', [['Page 1', 'Exported text.'], ['Page 2', 'More exported text.']], file.id)
    const records = await exportedRecords(reader.cookie)
    expect(records).toContainEqual({ kind: 'material', id, learningId, title: 'Exported notes', file })
    expect(records.filter((record: { kind: string; materialId?: string }) => record.kind === 'materialSection' && record.materialId === id)).toEqual(
      body.sections.map((section, position) => ({ kind: 'materialSection', materialId: id, position, section: { ...section, page: null, start: null } })))
  })
})

describe('transcripts', () => {
  it('turn more than ten minutes of audio into sections, a round of clips at a time', async () => {
    const { staff, sourceCollection } = await learningFixture()
    const key = newId()
    const path = collectionFile(sourceCollection, key)
    await json(await uploadOriginal(path, staff.cookie, audioFile), 201)
    const minutes = 12
    const clips = Array.from({ length: minutes }, (_, index) => ({ audio: speechClip(minuteMs - 500), start: index * minuteMs }))
    const rounds = [clips.slice(0, materialTranscriptLimits.roundSegments), clips.slice(materialTranscriptLimits.roundSegments)]
    const sections = []
    for (const round of rounds) sections.push(...(await json(await transcriptRound(path, staff.cookie, round))).sections)
    // Each clip is transcribed in the content language, and becomes a section from the moment it starts.
    expect(sections).toEqual(clips.map(({ start }) => ({ id: expect.any(String), locator: `${start / minuteMs}:00`, text: transcript, format: 'plain', start })))
    expect(fishAudioDouble.calls.filter(entry => entry.path === 'asr')).toHaveLength(minutes)
    expect(fishAudioDouble.calls.at(-1)?.body).toMatchObject({ language: 'en', audioBytes: speechClip(minuteMs - 500).byteLength })
    // The rounds stored nothing; the transcript is saved with the material like any sections.
    const id = newId()
    await json(await saveMaterial(staff.cookie, id, { collectionId: sourceCollection, title: 'Recorded lecture', edition: '', sourceUrl: '',
      bankSlugs: [], sections, file: key }, null))
    expect((await readAll(staff.cookie, id, 0)).sections).toEqual(sections)
    const served = await call(`${materialAt(id, 0)}/file`, { cookie: staff.cookie })
    expect([served.headers.get('Content-Type'), served.headers.get('Content-Disposition')]).toEqual(['audio/mpeg', null])
    await served.arrayBuffer()
  })

  it('refuse a round before any provider hears it', async () => {
    const { staff, sourceCollection } = await learningFixture()
    const key = newId()
    const path = collectionFile(sourceCollection, key)
    await json(await uploadOriginal(path, staff.cookie, audioFile), 201)
    const clip = { audio: speechClip(1000), start: 0 }
    const tooMany = Array.from({ length: materialTranscriptLimits.roundSegments + 1 }, (_, index) => ({ ...clip, start: index * 1000 }))
    expect(await json(await transcriptRound(path, staff.cookie, tooMany), 413)).toEqual({ error: 'transcript_round_too_large' })
    expect(await json(await transcriptRound(path, staff.cookie, [{ audio: speechClip(materialTranscriptLimits.segmentMs + 1000), start: 0 }]), 400))
      .toEqual({ error: 'transcript_clip_too_long' })
    expect((await transcriptRound(path, staff.cookie, [{ audio: mp3, start: 0 }])).status).toBe(400)
    expect((await transcriptRound(path, staff.cookie, [{ ...clip, start: 2000 }, { ...clip, start: 1000 }])).status).toBe(400)
    // Only an audio or video original of the scope is transcribed.
    const document = newId()
    await json(await uploadOriginal(collectionFile(sourceCollection, document), staff.cookie, pdfFile()), 201)
    expect((await transcriptRound(collectionFile(sourceCollection, document), staff.cookie, [clip])).status).toBe(400)
    expect((await transcriptRound(collectionFile(sourceCollection, newId()), staff.cookie, [clip])).status).toBe(404)
    // Without transcription nothing is heard, nor is audio or video stored.
    expect(await withoutCapability('transcription', async () => json(await transcriptRound(path, staff.cookie, [clip]), 503))).toEqual({ error: 'ai_unavailable' })
    const untranscribed = newId()
    expect(await withoutCapability('transcription', async () =>
      json(await uploadOriginal(collectionFile(sourceCollection, untranscribed), staff.cookie, audioFile), 503))).toEqual({ error: 'ai_unavailable' })
    expect(await env.FILES.head(untranscribed)).toBeNull()
    // Past the account's AI burst limit.
    const form = new FormData()
    form.append('clip', new File([clip.audio.slice()], 'clip.ogg', { type: 'audio/ogg' }))
    form.append('start', '0')
    const refusing = { ...env, LEARNING_AI_LIMIT: { limit: async () => ({ success: false }) } }
    expect(await json(await app.fetch(new Request(`${origin}${path}/transcript`, { method: 'POST', headers: { Origin: origin, Cookie: staff.cookie }, body: form }),
      refusing, createExecutionContext()), 429)).toEqual({ error: 'rate_limited' })
    expect(fishAudioDouble.calls).toEqual([])
  })

  it('count a learner\'s rounds toward their daily allowance, storing nothing a round refuses', async () => {
    const { reader, ownFile, learningId } = await ownWorkFixture()
    const key = newId()
    await json(await uploadOriginal(ownFile(key), reader.cookie, { bytes: new Uint8Array([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70, 0x6d, 0x70, 0x34, 0x32]),
      name: 'Talk.mp4', type: typeOf('mp4') }), 201)
    const usage = () => env.DB.prepare('SELECT tokens FROM ai_daily_usage WHERE user_id = ? AND day = ?').bind(reader.id, Math.floor(Date.now() / dayMs)).first<number>('tokens')
    const { sections } = await json(await transcriptRound(ownFile(key), reader.cookie, [{ audio: speechClip(30_000), start: 0 }]))
    expect(sections).toEqual([{ id: expect.any(String), locator: '0:00', text: transcript, format: 'plain', start: 0 }])
    expect(await usage()).toBe(Math.ceil(30 * aiUsageEstimate.audioTokensPerSecond + transcript.length / aiUsageEstimate.charsPerToken))
    // With the allowance spent, a round is refused before the provider hears it, and nothing is stored or claimed for it.
    const files = await count('SELECT COUNT(*) AS count FROM stored_files')
    const heard = fishAudioDouble.calls.length
    await spendAllowance(reader.id, 1_000_000_000)
    expect(await json(await transcriptRound(ownFile(key), reader.cookie, [{ audio: speechClip(1000), start: 0 }]), 429)).toEqual({ error: 'ai_daily_limit' })
    expect(fishAudioDouble.calls).toHaveLength(heard)
    expect(await count('SELECT COUNT(*) AS count FROM stored_files')).toBe(files)
    expect(await count('SELECT COUNT(*) AS count FROM materials WHERE learning_id = ? AND user_id = ?', learningId, reader.id)).toBe(0)
  })

  it('refuse an original by its size and name before anything is stored or claimed', async () => {
    const { reader, ownFile } = await ownWorkFixture()
    const files = await count('SELECT COUNT(*) AS count FROM stored_files')
    const named = newId()
    expect(await json(await uploadOriginal(ownFile(named), reader.cookie, { ...audioFile, name: `${'a'.repeat(materialLimits.fileName)}.mp3` }), 400))
      .toEqual({ error: 'material_file_name_too_long' })
    const large = newId()
    expect(await json(await partRequests(ownFile(large), reader.cookie).begin({ ...audioFile, bytes: new Uint8Array(siteLimitDefaults.uploadBytes + 1) }), 413))
      .toEqual({ error: 'file_too_large', maxBytes: siteLimitDefaults.uploadBytes })
    for (const key of [named, large]) expect(await env.FILES.head(key)).toBeNull()
    expect(await count('SELECT COUNT(*) AS count FROM stored_files')).toBe(files)
    expect(await count('SELECT COUNT(*) AS count FROM stored_file_uploads')).toBe(0)
  })
})

describe('the sweep of originals', () => {
  it('removes originals no material names once their claim window passes, of both scopes', async () => {
    const { staff, reader, sourceCollection, ownFile, addOwn } = await ownWorkFixture()
    const named = await pdfMaterial(staff, sourceCollection, { title: 'Named original' })
    const loose = (await json(await uploadOriginal(collectionFile(sourceCollection, newId()), staff.cookie, pdfFile()), 201)).file.id
    const ownLoose = (await json(await uploadOriginal(ownFile(newId()), reader.cookie, docxFile), 201)).file.id
    const ownNamed = (await json(await uploadOriginal(ownFile(newId()), reader.cookie, docxFile), 201)).file.id
    await addOwn('Named own', [['', 'Kept text.']], ownNamed)
    // Within the window nothing goes.
    await removeUnusedFiles(env)
    for (const key of [named.file.id, loose, ownLoose, ownNamed]) expect(await env.FILES.head(key), key).not.toBeNull()
    await sweepAfterWindow()
    expect(await env.FILES.head(loose)).toBeNull()
    expect(await env.FILES.head(ownLoose)).toBeNull()
    expect(await env.FILES.head(named.file.id)).not.toBeNull()
    expect(await env.FILES.head(ownNamed)).not.toBeNull()
    expect(await count('SELECT COUNT(*) AS count FROM material_files WHERE id IN (?, ?)', loose, ownLoose)).toBe(0)
    expect(await unclaimedFiles()).toEqual([])
  })
})

describe('citations', () => {
  /** The fixture's lecture with a lesson whose text object cites `cites`, saved as its draft at revision 1. */
  const citingObject = (cites: object[]): LessonObject => ({ id: 'excerpt', region: 'notes', kind: 'text', text: sourceText, color: 'ink', cites } as LessonObject)

  it('let a lesson object cite sections of its collection, which its readers open beside it', async () => {
    const fixture = await learningFixture()
    const { staff, reader, peer, learningId, lectureId, reference, unlinkedSection, author: staffAuthor } = fixture
    // A section of a material outside the learning's collection is refused, as a lecture's references are.
    const elsewhere = await publishedPractice(staff.cookie, [question()], { title: 'Elsewhere' })
    const foreign = await pdfMaterial(staff, elsewhere.collection)
    const foreignSection = { materialId: foreign.id, revision: 0, sectionId: foreign.sections[0]!.id }
    expect((await staffAuthor(`/lectures/${lectureId}/lesson`, 'PUT', lessonSave(1, sampleLesson(citingObject([foreignSection]))))).status).toBe(409)
    expect((await staffAuthor(`/lectures/${lectureId}/lesson`, 'PUT', lessonSave(1, sampleLesson(citingObject([reference, reference]))))).status).toBe(400)
    await expectStatus(staffAuthor(`/lectures/${lectureId}/lesson`, 'PUT', lessonSave(1, sampleLesson(citingObject([reference])))), 200)
    await expectStatus(staffAuthor(`/learnings/${learningId}`, 'PATCH', { action: 'publish', revision: 0 }), 200)
    await expectStatus(staffAuthor(`/modules/${fixture.moduleId}`, 'PATCH', { action: 'publish', revision: 0 }), 200)
    const lessonPlace = { kind: 'lesson', learningId, lectureId }
    // Not before the lecture is published.
    expect((await openCitation(reader.cookie, { ...reference, place: lessonPlace })).status).toBe(404)
    await prepareNarration(staffAuthor, lectureId)
    await expectStatus(staffAuthor(`/lectures/${lectureId}`, 'PATCH', { action: 'publish', revision: 2 }), 200)

    expect((await json(await openCitation(reader.cookie, { ...reference, place: lessonPlace }))).section).toEqual({
      title: 'Approved learner reference', edition: '2026', locator: 'Page 2', text: sourceText, format: 'plain', sourceUrl: '', own: false,
    })
    // Only what the lesson cites opens from it, and only for its readers.
    expect((await openCitation(reader.cookie, { ...reference, sectionId: unlinkedSection, place: lessonPlace })).status).toBe(404)
    expect((await openCitation(peer.cookie, { ...reference, place: lessonPlace })).status).toBe(404)
    expect((await openCitation(reader.cookie, { ...reference, place: { ...lessonPlace, lectureId: newId() } })).status).toBe(404)
  })

  it('let an item on a learner\'s board cite what they read in its learning', async () => {
    const { reader, peer, learningPath, learningId, reference, unlinkedSection, mine, addOwn, admit } = await ownWorkFixture()
    const boardId = newId()
    await json(await mine(`${learningPath}/boards/${boardId}`, 'PUT', { title: 'Reading' }))
    const excerpt = { id: newId(), kind: 'text', box: { x: 0, y: 0, width: 300, height: 120 }, text: sourceText, color: 'ink', cites: [reference] }
    expect(await json(await mine(`${learningPath}/boards/${boardId}/items`, 'PUT', { revision: 0, put: [excerpt], remove: [] }))).toEqual({ revision: 1 })
    const boardPlace = { kind: 'board', learningId, boardId }
    // Any section the learner reads in the learning, cited or not by the learning itself, and their own materials there.
    expect((await json(await openCitation(reader.cookie, { ...reference, place: boardPlace }))).section).toMatchObject({ locator: 'Page 2', own: false })
    expect((await json(await openCitation(reader.cookie, { ...reference, sectionId: unlinkedSection, place: boardPlace }))).section).toMatchObject({ locator: 'Page 3' })
    const own = await addOwn('My notes', [['Page 1', 'Ownboardtext.']])
    const ownSection = { materialId: own.id, revision: 0, sectionId: own.body.sections[0]!.id }
    expect((await json(await openCitation(reader.cookie, { ...ownSection, place: boardPlace }))).section).toMatchObject({ text: 'Ownboardtext.', own: true })
    // Another learner reaches neither the board nor the reader's own material.
    await grant(peer.id, 'learning.boards')
    await admit(peer)
    expect((await openCitation(peer.cookie, { ...reference, place: boardPlace })).status).toBe(404)
    const peerBoard = newId()
    await json(await call(`${learningPath}/boards/${peerBoard}`, { cookie: peer.cookie, method: 'PUT', body: { title: 'Mine' } }))
    expect((await openCitation(peer.cookie, { ...ownSection, place: { ...boardPlace, boardId: peerBoard } })).status).toBe(404)
    await expectStatus(openCitation(peer.cookie, { ...reference, place: { ...boardPlace, boardId: peerBoard } }), 200)
  })

  it('let a learning cite hundreds of sections, which its authors read a page at a time', async () => {
    const { staff, sourceCollection, learningId, learningDetails, author: staffAuthor } = await learningFixture()
    const id = newId()
    const sections = longSections(learningLimits.references, 120, 'Cited')
    await json(await saveMaterial(staff.cookie, id, { collectionId: sourceCollection, title: 'Many sections', edition: '', sourceUrl: '', bankSlugs: [], sections, file: null }, null))
    await expectStatus(manage(staff.cookie, `/materials/${id}`, 'PATCH', { action: 'publish', revision: 0 }), 200)
    const references = sections.map(section => ({ materialId: id, revision: 0, sectionId: section.id }))
    const { learning } = await json(await staffAuthor(`/learnings/${learningId}`, 'PUT', { ...learningDetails, references, revision: 0 }))
    expect(learning.references).toHaveLength(learningLimits.references)
    expect((await staffAuthor(`/learnings/${learningId}`, 'PUT', { ...learningDetails, references: [...references, references[0]], revision: 1 })).status).toBe(400)
    const read = (refs: typeof references) => staffAuthor(`/learnings/${learningId}/sections?${new URLSearchParams(
      refs.map(ref => ['section', `${ref.materialId}:${ref.revision}:${ref.sectionId}`]))}`)
    expect((await json(await read(references.slice(0, learningLimits.sectionReads)))).sections).toHaveLength(learningLimits.sectionReads)
    expect((await read(references.slice(0, learningLimits.sectionReads + 1))).status).toBe(400)
  })
})

describe('documents on boards', () => {
  const viewerItem = (material: { id: string; revision: number }, page = 1, fields: object = {}) => ({
    id: newId(), kind: 'document', box: { x: 0, y: 0, width: 744, height: 470 },
    document: { materialId: material.id, revision: material.revision }, page, ...fields,
  })

  it('show a material on a learner\'s board with notes anchored to its pages', async () => {
    const { staff, reader, sourceCollection, learningPath } = await ownWorkFixture()
    const material = await pdfMaterial(staff, sourceCollection)
    const board = newId()
    await json(await call(`${learningPath}/boards/${board}`, { cookie: reader.cookie, method: 'PUT', body: { title: 'Reading' } }))
    const save = (put: object[], revision = 0) => call(`${learningPath}/boards/${board}/items`, { cookie: reader.cookie, method: 'PUT', body: { revision, put, remove: [] } })
    const viewer = viewerItem(material)
    const note = { id: newId(), kind: 'note', box: { x: 800, y: 0, width: 240, height: 156 }, text: 'Turns add up.', color: 'yellow', anchor: { item: viewer.id, page: 2 } }
    expect(await json(await save([viewer, note]))).toEqual({ revision: 1 })
    expect((await json(await call(`${learningPath}/boards/${board}/items`, { cookie: reader.cookie }))).content.items).toEqual([viewer, note])
    // A document viewer needs its material and page; other kinds have neither. A page may be any the file has.
    const { page: _page, ...pageless } = viewerItem(material)
    const { document: _document, ...documentless } = viewerItem(material)
    for (const item of [pageless, documentless, { ...note, id: newId(), page: 1 }, viewerItem(material, 0)]) {
      expect((await save([item], 1)).status).toBe(400)
    }
    expect(await json(await save([viewerItem(material, 1200)], 1))).toEqual({ revision: 2 })
  })

  it('let the tutor teach from the page on screen of a material it may cite, but not place viewers itself', async () => {
    const fixture = await ownWorkFixture()
    const { staff, reader, sourceCollection, learningId, learningDetails, lectureId, lectureDetails, reference, addOwn, author: staffAuthor } = fixture
    const shown = await pdfMaterial(staff, sourceCollection, { unpaged: true })
    const cited = { materialId: shown.id, revision: 0, sectionId: shown.sections[0]!.id }
    expect((await json(await staffAuthor(`/learnings/${learningId}`, 'PUT', { ...learningDetails, references: [...learningDetails.references, cited], revision: 0 }))).learning.revision).toBe(1)
    await expectStatus(staffAuthor(`/learnings/${learningId}`, 'PATCH', { action: 'publish', revision: 1 }), 200)
    expect((await json(await staffAuthor(`/lectures/${lectureId}`, 'PUT', { ...lectureDetails, references: [reference, cited], revision: 1 }))).lecture.revision).toBe(2)
    await prepareNarration(staffAuthor, lectureId)
    await expectStatus(staffAuthor(`/lectures/${lectureId}`, 'PATCH', { action: 'publish', revision: 2 }), 200)
    const section = (await json(await call(fixture.learningPath, { cookie: reader.cookie }))).learning.sections
      .find((entry: { materialId: string }) => entry.materialId === shown.id)
    expect(section).toMatchObject({ viewerPage: 1, file: shown.file })
    expect(section).not.toHaveProperty('page')
    // A learning lists its cited sections without their text, which the reader reads with the material.
    expect(section).not.toHaveProperty('text')

    const readingBoard = newId()
    await json(await call(`${fixture.learningPath}/boards/${readingBoard}`, { cookie: reader.cookie, method: 'PUT', body: { title: 'Reading' } }))
    const ask = (documentPage: object, place: object = { boardId: readingBoard }) => askTutor(reader.cookie, { kind: 'learning', question: 'What does this page show?', place: { learningId, ...place }, documentPage })
    const onScreen = { materialId: shown.id, revision: 0, page: 1 }
    // A document page belongs to a conversation about a board, and must be one the conversation may cite.
    expect((await ask(onScreen, { lectureId })).status).toBe(400)
    expect(await json(await ask({ ...onScreen, page: 2 }), 409)).toEqual({ error: 'tutor_context_changed' })
    const { turn } = await json(await ask(onScreen))
    const input = userInput(modelProvider.lastChat().body)
    expect(input.documentPage).toEqual({ title: 'Winding pages', page: 1 })
    expect(input.studyMaterials).toEqual(expect.arrayContaining([expect.objectContaining({ text: pageOne })]))
    expect(JSON.stringify(input.studyMaterials)).not.toContain(pageTwo)
    expect(turn.reply.citations).toEqual(expect.arrayContaining([expect.objectContaining({ title: 'Winding pages', locator: 'Page 1' })]))
    // The learner's own material pages by its sections.
    const own = await addOwn('My notes', [['Intro', 'Ownpageone text.'], ['Method', 'Ownpagetwo text.']])
    await json(await ask({ materialId: own.id, revision: 0, page: 2 }))
    expect(JSON.stringify(userInput(modelProvider.lastChat().body).studyMaterials)).toContain('Ownpagetwo')
    // A presentation pages by its slides: a long slide read in two sections is one page, the slide the viewer shows.
    const { file: deckFile } = await json(await uploadOriginal(fixture.ownFile(newId()), reader.cookie, pptxFile), 201)
    const deckId = newId()
    const slides = [['Slide 1', 'Slideone text.', 1], ['Slide 2', 'Slidetwo first part.', 2], ['Slide 2', 'Slidetwo second part.', 2]] as const
    await json(await addOwnMaterial(reader.cookie, fixture.learningPath, deckId, {
      title: 'Windings deck', file: deckFile.id,
      sections: slides.map(([locator, text, page]) => ({ id: newId(), locator, text, page, format: 'plain' as const })),
    }))
    await json(await ask({ materialId: deckId, revision: 0, page: 2 }))
    const slideTwo = JSON.stringify(userInput(modelProvider.lastChat().body).studyMaterials)
    expect(slideTwo).toContain('Slidetwo first part')
    expect(slideTwo).toContain('Slidetwo second part')
    expect(slideTwo).not.toContain('Slideone')
    // A browser does not show a presentation itself, so its original is saved under its name.
    expect((await call(`${materialAt(deckId, 0)}/file`, { cookie: reader.cookie })).headers.get('Content-Disposition'))
      .toContain('Windings.pptx')

    // The tutor's drawing tools cannot place a viewer on a board.
    const boardId = newId()
    await json(await call(`${fixture.learningPath}/boards/${boardId}`, { cookie: reader.cookie, method: 'PUT', body: { title: 'Reading' } }))
    modelProvider.script(request => {
      if (userInput(request).question !== 'Put the document here') return undefined
      if (toolResults(request.messages).size) return { content: 'Open the document from Materials instead.' }
      return { tool_calls: [toolCall('document', 'add_items', { items: [{ kind: 'document', box: { x: 0, y: 0, width: 744, height: 470 }, document: { materialId: newId(), revision: 0 }, page: 1 }] })] }
    })
    const placed = await json(await askTutor(reader.cookie, { kind: 'learning', question: 'Put the document here', place: { learningId, boardId } }))
    expect(placed.turn.reply.proposal?.shapes ?? []).toEqual([])
    expect(toolResults(modelProvider.lastChat().body.messages).get('document').error).toBeTruthy()
  })
})
