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
  const input: MaterialInput = { collectionId, title, edition: '', sourceUrl: '', practiceSetIds: [], sections, file: file.id }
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

describe('own materials', () => {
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
      practiceSetIds: [], sections, file: key }, null))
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
    await json(await saveMaterial(staff.cookie, id, { collectionId: sourceCollection, title: 'Many sections', edition: '', sourceUrl: '', practiceSetIds: [], sections, file: null }, null))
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
