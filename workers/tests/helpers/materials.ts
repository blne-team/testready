import { env } from 'cloudflare:workers'
import {
  materialFileLimits, newId, sectionBatches, speechClipFormat, type MaterialSection,
} from '@testready/shared'
import { digest } from '../../src/platform/digest'
import { api, call, json, manage, origin } from './api'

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
async function writeSections(path: string, cookie: string, save: string, sections: MaterialSection[]) {
  const batches = sectionBatches(sections)
  let from = 0
  let response: Response | undefined
  for (const [index, batch] of batches.entries()) {
    response = await call(`${path}/sections`, { cookie, method: 'PUT', body: { save, from, sections: batch, last: index === batches.length - 1 } })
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
  bankSlugs: string[]
  file: string | null
  sections: MaterialSection[]
}

/**
 * Saves collection material `id` as its editor does, at `revision` (null for a new one): its details, then its sections
 * in batches. Answers the response that ended the save: the details' when they were refused, else the last batch's.
 */
export async function saveMaterial(cookie: string, id: string, { sections, ...details }: MaterialInput, revision: number | null) {
  const begun = await manage(cookie, `/materials/${id}`, 'PUT', { ...details, revision })
  if (!begun.ok) return begun
  const { save } = await begun.json() as { save: string }
  return writeSections(`${api}/manager/materials/${id}`, cookie, save, sections)
}

/**
 * Adds a learner's own material `id` to the learning at `learningPath` as the browser does: its title and original, then
 * its sections in batches. Answers the response that ended the save.
 */
export async function addOwnMaterial(cookie: string, learningPath: string, id: string,
  { title, sections, file }: { title: string; sections: MaterialSection[]; file: string | null }) {
  const begun = await call(`${learningPath}/materials/${id}`, { cookie, method: 'PUT', body: { title, file } })
  if (!begun.ok) return begun
  const { save } = await begun.json() as { save: string }
  return writeSections(`${learningPath}/materials/${id}`, cookie, save, sections)
}

/** `count` sections of `chars` characters of words each, named `name` and their number. */
export const longSections = (count: number, chars: number, name = 'Chapter') => Array.from({ length: count }, (_, index) => ({
  id: newId(), locator: `${name} ${index + 1}`, format: 'plain' as const,
  text: `Sectionword${index} ` + 'The windings of a transformer set its voltage ratio and its current ratio. '.repeat(Math.ceil(chars / 74)).slice(0, chars - 20).trimEnd(),
}))
