import { env } from 'cloudflare:workers'
import { materialFileLimits, materialFormatOf, newId, sectionBatches, speechClipFormat, storedFileLimits, type MaterialRead, type MaterialSection } from '@testready/shared'
import { vi } from 'vitest'
import { digest } from '../../src/platform/digest'
import { call, json, origin } from './api'
import type { TestMember, TestOrganization } from './organizations'

/**
 * Materials as the browser saves them: an original streamed in one request or sent in parts, its transcript in rounds of
 * speech clips, and a material's details followed by its sections in batches.
 */

/** A file as the browser sends it: its bytes, name and its format's media type. */
export interface OriginalFile {
  bytes: Uint8Array
  name: string
  type: string
}

/** The SHA-256 of `bytes` in hex, as the browser computes it for the upload. */
export const sha256Of = (bytes: Uint8Array) => digest(bytes.slice())

const request = (path: string, cookie: string, method: string, body: BodyInit, headers: Record<string, string> = {}) =>
  env.SITE.fetch(new Request(`${origin}${path}`, { method, headers: { Origin: origin, Cookie: cookie, ...headers }, body }))

/**
 * Uploads `file` as an original under `path` (`…/material-files/:key`) in one request, as the browser does with a file
 * of at most `materialFileLimits.partBytes`; `sha256` overrides the digest it declares.
 */
export async function uploadOriginal(path: string, cookie: string, file: OriginalFile, sha256?: string) {
  return request(`${path}?${new URLSearchParams({ name: file.name })}`, cookie, 'PUT', file.bytes.slice(), {
    'Content-Type': file.type, 'X-Content-SHA256': sha256 ?? await sha256Of(file.bytes),
  })
}

/** The requests of an upload in parts under `path` (`…/material-files/:key`). */
export function partRequests(path: string, cookie: string) {
  return {
    begin: (file: OriginalFile) => call(`${path}/uploads`, {
      cookie, method: 'POST', body: { name: file.name, type: file.type, bytes: file.bytes.byteLength },
    }),
    part: (file: OriginalFile, number: number) => request(`${path}/uploads/parts/${number}`, cookie, 'PUT',
      file.bytes.slice((number - 1) * materialFileLimits.partBytes, number * materialFileLimits.partBytes)),
    complete: (parts: { partNumber: number; etag: string }[]) => call(`${path}/uploads/complete`, { cookie, method: 'POST', body: { parts } }),
    abort: () => call(`${path}/uploads`, { cookie, method: 'DELETE' }),
  }
}

/** Uploads `file` in parts under `path`, as the browser does with a file larger than one request; answers the stored file. */
export async function uploadInParts(path: string, cookie: string, file: OriginalFile) {
  const parts = partRequests(path, cookie)
  const { parts: count } = await json(await parts.begin(file), 201) as { parts: number }
  const tags = []
  for (let number = 1; number <= count; number++) tags.push(await json(await parts.part(file, number)))
  return json(await parts.complete(tags), 201)
}

/**
 * A speech clip of `ms` as the browser encodes one (`speech-clip.ts`): an Ogg stream of an Opus identification header, a
 * comment header and one audio page whose granule position gives its length.
 */
export function speechClip(ms: number) {
  const preSkip = 312
  const page = (type: number, granule: bigint, sequence: number, packet: Uint8Array) => {
    const bytes = new Uint8Array(27 + 1 + packet.length)
    const view = new DataView(bytes.buffer)
    bytes.set([0x4f, 0x67, 0x67, 0x53, 0, type])
    view.setBigInt64(6, granule, true)
    view.setUint32(14, 1, true)
    view.setUint32(18, sequence, true)
    bytes[26] = 1
    bytes[27] = packet.length
    bytes.set(packet, 28)
    return bytes
  }
  const head = new Uint8Array(19)
  head.set(new TextEncoder().encode('OpusHead'))
  head[8] = 1
  head[9] = 1
  new DataView(head.buffer).setUint16(10, preSkip, true)
  new DataView(head.buffer).setUint32(12, speechClipFormat.sampleRate, true)
  const tags = new Uint8Array(16)
  tags.set(new TextEncoder().encode('OpusTags'))
  const pages = [page(2, 0n, 0, head), page(0, 0n, 1, tags), page(4, BigInt(preSkip + ms * 48), 2, new Uint8Array([0xf8, 0xff, 0xfe]))]
  const bytes = new Uint8Array(pages.reduce((sum, part) => sum + part.length, 0))
  pages.reduce((offset, part) => (bytes.set(part, offset), offset + part.length), 0)
  return bytes
}

/** A round of clips for `…/material-files/:key/transcript`, each with the moment it starts. */
export function transcriptRound(path: string, cookie: string, clips: { audio: Uint8Array; start: number }[]) {
  const form = new FormData()
  for (const clip of clips) {
    form.append('clip', new File([clip.audio.slice()], `clip.${speechClipFormat.extension}`, { type: speechClipFormat.type }))
    form.append('start', String(clip.start))
  }
  return request(`${path}/transcript`, cookie, 'POST', form)
}

/**
 * Writes `sections` into the save `save` begun at `path` (`…/materials/:id`), batch by batch, as the browser does;
 * answers the last batch's response.
 */
async function writeSections(org: TestOrganization, who: TestMember, path: string, save: string, sections: MaterialSection[]) {
  const batches = sectionBatches(sections)
  let from = 0
  let response: Response | undefined
  for (const [index, batch] of batches.entries()) {
    response = await org.call(who, `${path}/sections`, 'PUT', { save, from, sections: batch, last: index === batches.length - 1 })
    if (!response.ok) return response
    if (index < batches.length - 1) await response.json()
    from += batch.length
  }
  return response!
}

/** A collection material's draft as its editor saves it: its details and sections. */
export interface MaterialInput {
  collectionId: string
  title: string
  edition: string
  sourceUrl: string
  practiceSetIds: string[]
  file: string | null
  sections: MaterialSection[]
}

/**
 * Saves collection material `id` as its editor does, at `revision` (null for a new one): its details, then its sections
 * in batches. Answers the response that ended the save: the details' when they were refused, else the last batch's.
 */
export async function saveMaterial(org: TestOrganization, who: TestMember, id: string, { sections, ...details }: MaterialInput, revision: number | null) {
  const begun = await org.call(who, `/materials/${id}`, 'PUT', { ...details, revision })
  return begun.ok ? writeSections(org, who, `/materials/${id}`, (await begun.json() as { save: string }).save, sections) : begun
}

/**
 * Adds a member's own material `id` to a learning as the browser does: its title and original, then its sections in
 * batches. Answers the response that ended the save.
 */
export async function addOwnMaterial(org: TestOrganization, who: TestMember, learning: string, id: string,
  { title, sections, file }: { title: string; sections: MaterialSection[]; file: string | null }) {
  const path = `/learnings/${learning}/materials/${id}`
  const begun = await org.call(who, path, 'PUT', { title, file })
  return begun.ok ? writeSections(org, who, path, (await begun.json() as { save: string }).save, sections) : begun
}

/** The bytes of a small PDF; `marker` tells one from another. */
const pdf = (marker = 'document') => new TextEncoder().encode(`%PDF-1.4\n% ${marker}\n%%EOF\n`)
const typeOf = (extension: string) => materialFormatOf(`file.${extension}`)!.type
/** Originals as people have them: a PDF, a Word document (a ZIP archive's first bytes, as every Office Open XML file is) and a recording. */
export const pdfFile = (marker?: string): OriginalFile => ({ bytes: pdf(marker), name: 'Winding pages.pdf', type: typeOf('pdf') })
export const docxFile: OriginalFile = { bytes: new TextEncoder().encode('PK\x03\x04 word/document.xml'), name: 'Workbook.docx', type: typeOf('docx') }
export const audioFile: OriginalFile = { bytes: new Uint8Array([0x49, 0x44, 0x33, 0x04, 0, 0, 0, 0, 0, 0, 0, 0]), name: 'Lecture.mp3', type: typeOf('mp3') }
/** A PDF of `bytes`, every byte past its header a space. */
export const largePdf = (bytes: number): OriginalFile => {
  const file = new Uint8Array(bytes).fill(0x20)
  file.set(pdf())
  return { bytes: file, name: 'Large book.pdf', type: typeOf('pdf') }
}

/** Runs `task` once the claim window of everything stored so far has passed. */
export async function afterWindow<T>(task: () => Promise<T>) {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(Date.now() + storedFileLimits.claimMs + 1)
  try {
    return await task()
  } finally {
    vi.useRealTimers()
  }
}

/** Every section of material `id` at `revision`, read page by page as a reader does; and the pages it took. */
export async function readAll(org: TestOrganization, who: TestMember, id: string, revision: number) {
  const sections: MaterialSection[] = []
  let [pages, material]: [number, any] = [0, undefined]
  for (let from: number | null = 0; from !== null; pages++) {
    const read: MaterialRead = await json(await org.call(who, `/materials/${id}/revisions/${revision}?from=${from}`))
    material = read.material
    sections.push(...read.sections)
    from = read.next
  }
  return { material, sections, pages }
}

/** `count` sections of `chars` characters of words each, named `name` and their number. */
export const longSections = (count: number, chars: number, name = 'Chapter') => Array.from({ length: count }, (_, index) => ({
  id: newId(), locator: `${name} ${index + 1}`, format: 'plain' as const,
  text: `Sectionword${index} ` + 'The windings of a transformer set its voltage ratio and its current ratio. '.repeat(Math.ceil(chars / 74)).slice(0, chars - 20).trimEnd(),
}))
