import { wholeUploadBytes, newId, rasterImageType, storedFileLimits, workerLimits, type QuotaUse } from '@testready/shared'
import { hexOf } from './digest'
import { badRequest, fail, requestBodyLimit, StoredFileConflict, type Bindings, type RequestContext } from './http'
import { siteLimit } from './quotas'
import { notFound } from './request'

/**
 * Stored files: the one protocol by which every file the Worker keeps is stored, claimed, served and swept, in one private
 * R2 bucket (`FILES`) with one D1 claim table (`stored_files`: key, kind, size, upload time).
 *
 * - Key: a fresh key that never names other bytes: a new UUIDv7 for an uploaded or generated file, or the content hash of
 *   what decides a content-addressed file. Claimed bytes never change under their key; no key is derived from an owner or
 *   prefixed by its kind, which is the claim's `kind`.
 * - Order: the bytes are stored first, by a conditional put that never replaces bytes a key holds, then, in the batch
 *   that needs them, the claim (`claimStatement`, only while the bytes are within their claim window, so no sweep has
 *   judged them yet) and the kind's own row, which names the key (`claimed`) with its owner and the kind's fields. A file
 *   one owner stores under a key it chose goes through `storeClaimedFile`, which runs this order with the owner's rows.
 * - Sources: bytes the Worker made (a model's image, a narration clip) are stored as they are (`storeObject`). A file the
 *   browser uploads is streamed to R2 without the Worker holding it (`uploadedFile`), or past one request sent in R2
 *   multipart parts (`beginParts`, `storePart`, `completeParts`). A file sent in one request declares its SHA-256, computed
 *   in the browser and verified by R2 as it stores the bytes, which recognises a retry of the same bytes and refuses other
 *   bytes under the key. A file sent in parts declares no hash: R2 verifies no whole-file checksum of a multipart object,
 *   so its bytes are only what the Worker streamed as its parts, each of its declared size and the first of its type, and
 *   a retry of its completion recognises the object by the upload's own tag (`stored_file_uploads.tag`), which the
 *   Worker set on the upload when it began it. The Worker hashes bytes it makes or receives whole (a model's image, a
 *   narration clip, an agent's inline image or animation), never a browser's upload. An upload is at most the site's upload limit
 *   (`SiteLimitValues.uploadBytes`; a file uploaded in one request also `wholeUploadBytes`).
 * - Room: an owner whose files count toward a learner's stored files checks the learner's file quota
 *   (`fileStorageOf`) before the bytes are stored and again as its row is written.
 * - Expiry: bytes whose claim window passed with no claim naming them have expired; no claim will ever name them, and
 *   storing the key again replaces them (a delete, then the same conditional put), for every kind, so bytes stored but
 *   never claimed (a crashed request) do not hold their key until the sweep.
 * - Serving: `serveStoredObject` serves the key the kind's access check answered, cached as its kind declares
 *   (`storedFileKinds`).
 * - Sweeping: `sweepStoredFiles` deletes the claims past their window that nothing uses, with the kinds' rows naming them,
 *   then the objects past the window that no claim names, a bounded part of R2's listing each daily run.
 */
/**
 * Every kind of stored file, with whom it is served to: `audience` content (staff and readers) the browser may keep, as
 * its bytes never change under their key; `learner` files are one learner's private data, which the browser keeps nothing
 * of, so nothing of theirs stays after sign-out; `learning` files are their learning's, audience content in a staff
 * learning and the learner's own in theirs. A `whole` kind's file is uploaded in one request (`wholeUploadBytes`);
 * another's may come in parts.
 */
const storedFileKinds = {
  question_image: { served: 'audience', whole: true }, material_file: { served: 'audience', whole: false },
  own_material_file: { served: 'learner', whole: false }, board_image: { served: 'learner', whole: true },
  lecture_media: { served: 'learning', whole: true }, narration_clip: { served: 'audience', whole: false },
} as const satisfies Record<string, { served: 'audience' | 'learner' | 'learning'; whole: boolean }>
export type StoredFileKind = keyof typeof storedFileKinds
/** Whom a file of `kind` is served to: its kind's audience, or for a learning's file, its learning's (`own`, a learner's). */
const servedTo = (kind: StoredFileKind, own: boolean) => {
  const { served } = storedFileKinds[kind]
  return served === 'learning' ? own ? 'learner' : 'audience' : served
}
const kinds = Object.keys(storedFileKinds) as StoredFileKind[]

/** The media type of a supported raster image from its bytes, held whole by the Worker: a model's image, an agent's inline image. */
export function rasterImageContentType(bytes: Uint8Array) {
  const type = rasterImageType(String.fromCharCode(...bytes.subarray(0, 12)))
  return type ? `image/${type}` : undefined
}

/**
 * The body limit of a route that uploads a stored file in one request: one request's body (`workerLimits.requestBytes`),
 * else `file_too_large`; the stored-file protocol refuses a file past the site's upload limit before storing it.
 */
export const wholeUpload = requestBodyLimit(workerLimits.requestBytes, 'file_too_large')

/** The start of the claim window now: a claim may still be written for bytes uploaded since, and the sweep judges only older objects. */
export const claimWindowStart = () => Date.now() - storedFileLimits.claimMs

/** SQL: the stored file `key` (a SQL expression) was uploaded at or after `windowStart`, the claim window's start (`claimWindowStart`). */
export const inClaimWindow = (key: string, windowStart: string) =>
  `(SELECT file.created_at FROM stored_files file WHERE file.key = ${key}) >= ${windowStart}`

/**
 * Why a file was not stored: its bytes are not of its kind; its owner is out of reach or the key is another's; it is
 * larger than the site's upload limit (`maxBytes`); or it would take a learner past their file quota (`files`, the
 * quota and the bytes they keep).
 */
export type FileRefusal = 'invalid' | 'missing' | { maxBytes: number } | { files: QuotaUse }

/**
 * The rows that own a file an owner stores under a key it chose, as `storeClaimedFile` runs them. `check` selects a row
 * while the owner may hold the file (in reach, and the key neither another owner's nor `claimedOtherwise`), whose `room`
 * says whether the owner has room for it: `1` for an owner that keeps any number of files, else the learner's file
 * quota with the file (`fileStorageOf`), with its `used` and `quota` columns. `insert` writes the kind's row naming the key,
 * guarded as `check` is and by the claim (`claimed`); `written` selects that row. `with` go in the same batch, such as an
 * audit entry.
 */
export interface FileOwner {
  check: D1PreparedStatement
  insert: D1PreparedStatement
  written: D1PreparedStatement
  with?: D1PreparedStatement[]
}

/**
 * Where a stored file's bytes come from: bytes the Worker made, such as a model's image (`contentType` undefined when they
 * are not of the kind), or a file the browser uploads in the request, streamed to R2 as it arrives (`uploadedFile`).
 */
export type FileSource = { bytes: Uint8Array; contentType: string | undefined } | { upload: ReadableStream<Uint8Array>; file: StreamedFile }

/**
 * Stores the file `source` gives as the stored file `key` of `kind`, for the owner `owner` describes: refuses before
 * storing when the owner may not hold it, then stores the bytes (`storeObject`, or for an upload `storeUpload`), claims
 * them and writes the owner's row in one batch, which rechecks the owner; when that wrote nothing, answers why. An
 * upload's other bytes under the key throw `StoredFileConflict`; a retry of the same upload succeeds.
 */
export async function storeClaimedFile(env: Bindings, kind: StoredFileKind, key: string, source: FileSource, owner: FileOwner): Promise<'stored' | FileRefusal> {
  if ('bytes' in source && !source.contentType) return 'invalid'
  const refused = await ownerRefusal(env, owner, 'bytes' in source ? null : { kind, bytes: source.file.bytes })
  if (refused) return refused
  const stored = 'bytes' in source ? await storeObject(env, key, source.bytes, source.contentType!) : await storeUpload(env, key, source.upload, source.file)
  return stored === 'invalid' ? stored : claimFor(env, kind, key, stored, owner)
}

/** The answer to a file that was not stored. */
export function refusedFile(c: RequestContext, refusal: FileRefusal) {
  if (refusal === 'invalid') return badRequest()
  if (refusal === 'missing') return notFound(c)
  return 'maxBytes' in refusal ? fail(c, 'file_too_large', 413, refusal) : fail(c, 'file_storage_limit', 409, refusal.files)
}

/**
 * The object stored under its key has expired: its claim window passed while no claim named it, so no claim ever will, and
 * new bytes for the key replace it.
 */
async function expired(env: Bindings, object: R2Object) {
  return object.uploaded.getTime() < claimWindowStart()
    && !await env.DB.prepare('SELECT 1 FROM stored_files WHERE key = ?').bind(object.key).first()
}

/** Bytes stored under a key: when they were uploaded, which starts their claim window, and their size. */
export interface StoredBytes {
  uploaded: number
  bytes: number
  /** What was stored with the bytes about them (`storeObject`), which so belongs to these bytes and no other take. */
  metadata: Record<string, string>
}
const storedBytes = (object: R2Object): StoredBytes => ({ uploaded: object.uploaded.getTime(), bytes: object.size, metadata: object.customMetadata ?? {} })

/**
 * Stores `bytes` the Worker made, of `contentType`, under `key`, unless the key holds them already: the Worker names what
 * it makes by a fresh id or by what decides its bytes (a narration clip's content), so bytes under the key are these and
 * are kept. An expired object (`expired`) is deleted and replaced through the same conditional put, so a concurrent store
 * of the key still finds one take. `metadata` is stored with the bytes. Answers the bytes stored, with theirs.
 */
export async function storeObject(env: Bindings, key: string, bytes: Uint8Array | ArrayBuffer, contentType: string,
  metadata: Record<string, string> = {}): Promise<StoredBytes> {
  const put = () => env.FILES.put(key, bytes, { onlyIf: new Headers({ 'If-None-Match': '*' }), httpMetadata: { contentType }, customMetadata: metadata })
  const stored = await put()
  if (stored) return storedBytes(stored)
  let existing = await env.FILES.head(key)
  if (existing && await expired(env, existing)) {
    await env.FILES.delete(key)
    const replaced = await put()
    if (replaced) return storedBytes(replaced)
    existing = await env.FILES.head(key)
  }
  if (!existing) throw new StoredFileConflict()
  return storedBytes(existing)
}

/**
 * The bytes stored under `key`; null when nothing is stored there or the object there has expired, so storing the key's
 * bytes replaces it.
 */
export async function uploadedAt(env: Bindings, key: string) {
  const object = await env.FILES.head(key)
  return object && !await expired(env, object) ? storedBytes(object) : null
}

/**
 * The claims of stored `files` of `kind`, for the batch that writes the kind's rows naming them: each is claimed with its
 * size while its bytes are within their claim window, and a key claimed already keeps its claim.
 */
export function claimStatement(db: D1Database, kind: StoredFileKind, files: (Pick<StoredBytes, 'uploaded' | 'bytes'> & { key: string })[]) {
  return db.prepare(`INSERT INTO stored_files (key, kind, bytes, created_at)
    SELECT json_extract(value, '$.key'), ?1, json_extract(value, '$.bytes'), json_extract(value, '$.uploaded') FROM json_each(?2)
    WHERE json_extract(value, '$.uploaded') >= ?3 ON CONFLICT(key) DO NOTHING`).bind(kind, JSON.stringify(files.map(({ key, uploaded, bytes }) => ({ key, uploaded, bytes }))), claimWindowStart())
}

/** SQL: the stored file `key` (a SQL expression) is claimed as `kind`, so a row of the kind may name it. */
export const claimed = (kind: StoredFileKind, key: string) =>
  `EXISTS (SELECT 1 FROM stored_files stored WHERE stored.key = ${key} AND stored.kind = '${kind}')`
/** SQL: the stored file `key` (a SQL expression) is claimed as another kind than `kind`. */
export const claimedOtherwise = (kind: StoredFileKind, key: string) =>
  `EXISTS (SELECT 1 FROM stored_files stored WHERE stored.key = ${key} AND stored.kind != '${kind}')`

/**
 * Serves the stored file of `kind` under `key` once the kind's access check in SQL has answered the key, with HEAD and
 * byte ranges so players can seek and read pages without fetching the whole file. A missing object is `not_found`. The
 * browser may keep a private copy of audience content, also after its reader loses access, and nothing of a learner's.
 * The browser never sniffs another type from the bytes, and a file with a `download` name is saved under it rather than
 * shown, so a stored document (HTML among them) never runs as a page of the site. A kind served by its `learning` says
 * whether that learning is a learner's own (`own`).
 */
export async function serveStoredObject(c: RequestContext, kind: StoredFileKind, key: string, { download, own = false }: { download?: string; own?: boolean } = {}) {
  const bucket = c.env.FILES
  const ranged = c.req.header('Range') && !c.req.header('If-Range')
  const headers = new Headers({
    'Accept-Ranges': 'bytes',
    'Cache-Control': servedTo(kind, own) === 'audience' ? `private, max-age=${storedFileLimits.cacheSeconds}, immutable` : 'private, no-store',
    'X-Content-Type-Options': 'nosniff',
    ...download !== undefined && { 'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(download)}` },
  })
  if (c.req.method === 'HEAD') {
    const object = await bucket.head(key)
    if (!object) return notFound(c)
    object.writeHttpMetadata(headers)
    headers.set('Content-Length', String(object.size))
    headers.set('ETag', object.httpEtag)
    return new Response(null, { headers })
  }
  let object: R2ObjectBody | null
  try {
    object = await bucket.get(key, ranged ? { range: c.req.raw.headers } : undefined)
  } catch (error) {
    // R2 reports a range outside the object as error 10039.
    if (!(error instanceof Error) || !error.message.endsWith('(10039)')) throw error
    const head = await bucket.head(key)
    if (!head) return notFound(c)
    headers.set('Content-Range', `bytes */${head.size}`)
    return new Response(null, { status: 416, headers })
  }
  if (!object) return notFound(c)
  headers.set('ETag', object.httpEtag)
  object.writeHttpMetadata(headers)
  const range = object.range
  if (ranged && range && 'offset' in range && 'length' in range && range.offset !== undefined && range.length !== undefined) {
    headers.set('Content-Range', `bytes ${range.offset}-${range.offset + range.length - 1}/${object.size}`)
    headers.set('Content-Length', String(range.length))
    return new Response(object.body, { status: 206, headers })
  }
  headers.set('Content-Length', String(object.size))
  return new Response(object.body, { headers })
}

/**
 * The daily sweep of every stored file. Aborts the multipart uploads left unfinished past their claim window
 * (`beginParts`); deletes the claims past their claim window that nothing uses, where `used` gives each kind's SQL
 * condition on the claim `file`, and with them the kinds' rows naming them; then the objects past the window that no
 * claim names, one listing page at a time, at most `storedFileLimits.sweptListings` pages a run from the key the last
 * run stopped at (`stored_file_sweep`), so a run stays within its subrequests however many objects R2 holds; once a
 * listing ends, the next run starts again from the first key. A claim is written only within its object's window, so an
 * object the sweep finds unclaimed is never claimed again.
 */
export async function sweepStoredFiles(env: Bindings, used: Record<StoredFileKind, string>) {
  const settled = claimWindowStart()
  const [uploads, position] = await env.DB.batch([
    env.DB.prepare('SELECT key, upload_id AS uploadId FROM stored_file_uploads WHERE created_at < ? ORDER BY created_at LIMIT ?')
      .bind(settled, storedFileLimits.sweptUploads),
    env.DB.prepare('SELECT after FROM stored_file_sweep'),
  ])
  const stale = uploads!.results as { key: string; uploadId: string }[]
  // An upload R2 no longer has (completed, or aborted already) fails its abort; its record ends all the same, and parts
  // an abort left behind R2 removes itself with the upload after 7 days, so no upload stops the sweep.
  await Promise.all(stale.map(({ key, uploadId }) => env.FILES.resumeMultipartUpload(key, uploadId).abort()
    .catch((error: unknown) => console.warn('TestReady multipart abort failed', { key, error: String(error) }))))
  if (stale.length) {
    await env.DB.prepare('DELETE FROM stored_file_uploads WHERE key IN (SELECT value FROM json_each(?))').bind(JSON.stringify(stale.map(row => row.key))).run()
  }
  await env.DB.prepare(`DELETE FROM stored_files AS file WHERE file.created_at < ?1 AND NOT (CASE file.kind
    ${kinds.map(kind => `WHEN '${kind}' THEN ${used[kind]}`).join('\n    ')} END)`).bind(settled).run()
  // R2's objects are listed in key order from where the last run stopped, at most `sweptListings` pages a run.
  let after = (position!.results[0] as { after: string | null }).after
  for (let listed = 0; listed < storedFileLimits.sweptListings; listed++) {
    const page = await env.FILES.list(after === null ? {} : { startAfter: after })
    const keys = page.objects.filter(object => object.uploaded.getTime() < settled).map(object => object.key)
    if (keys.length) {
      const { results } = await env.DB.prepare('SELECT key FROM stored_files WHERE key IN (SELECT value FROM json_each(?1))')
        .bind(JSON.stringify(keys)).all<{ key: string }>()
      const claimedKeys = new Set(results.map(row => row.key))
      const unclaimed = keys.filter(key => !claimedKeys.has(key))
      if (unclaimed.length) await env.FILES.delete(unclaimed)
    }
    after = page.truncated ? page.objects.at(-1)!.key : null
    if (after === null) break
  }
  await env.DB.prepare('UPDATE stored_file_sweep SET after = ?').bind(after).run()
}

/**
 * A file the browser streams to the Worker, as its request declares it: its media type, its size, the SHA-256 of its
 * bytes (hex) that R2 verifies as it stores them, and `fits`, which checks the first bytes of a file of the type (at
 * least 12 as a binary string, fewer only for a shorter file).
 */
interface StreamedFile {
  type: string
  bytes: number
  sha256: string
  fits: (head: string) => boolean
}

const headBytes = 12

/**
 * The bytes of `body` for R2, exactly `bytes` of them (a body of another length fails the stream, so R2 keeps nothing),
 * once its first bytes (`headBytes`, or the whole of a shorter file) are read and found of the file's type; null when they
 * are not, or the body ends before them, and the body is cancelled: bytes not of their type never reach R2.
 */
async function checkedBody(body: ReadableStream<Uint8Array>, bytes: number, fits: (head: string) => boolean) {
  const needed = Math.min(headBytes, bytes)
  const reader = body.getReader()
  const held: Uint8Array[] = []
  let head = ''
  while (head.length < needed) {
    const { done, value } = await reader.read()
    if (done) break
    held.push(value)
    head += String.fromCharCode(...value.subarray(0, needed - head.length))
  }
  if (head.length < needed || !fits(head)) {
    await reader.cancel()
    return null
  }
  return new ReadableStream<Uint8Array>({
    start(controller) {
      for (const part of held) controller.enqueue(part)
    },
    async pull(controller) {
      const { done, value } = await reader.read()
      if (done) controller.close()
      else controller.enqueue(value)
    },
    cancel: reason => reader.cancel(reason),
  }).pipeThrough(new FixedLengthStream(bytes))
}

/** The bytes under `key`, or null when it holds nothing or bytes that expired (deleted here, so the key takes new bytes). */
async function heldBytes(env: Bindings, key: string) {
  const existing = await env.FILES.head(key)
  if (!existing || !await expired(env, existing)) return existing
  await env.FILES.delete(key)
  return null
}

/**
 * The bytes under `key` if R2 verified them as `sha256`'s when it stored them, which a retry of the same upload finds; null
 * when the key holds nothing or bytes that expired. Other bytes, a multipart object's among them, throw `StoredFileConflict`.
 */
async function sameUpload(env: Bindings, key: string, sha256: string) {
  const existing = await heldBytes(env, key)
  if (!existing) return null
  if (hexOf(existing.checksums.sha256 ?? new ArrayBuffer(0)) !== sha256) throw new StoredFileConflict()
  return storedBytes(existing)
}

/** Claims the stored file `key` of `kind`, `stored`, and writes the owner's row naming it, in one batch; why not, when it wrote nothing. */
async function claimFor(env: Bindings, kind: StoredFileKind, key: string, stored: StoredBytes, owner: FileOwner, also: D1PreparedStatement[] = []) {
  const results = await env.DB.batch([claimStatement(env.DB, kind, [{ key, ...stored }]), owner.insert, ...owner.with ?? [], ...also, owner.written])
  return results.at(-1)!.results.length ? 'stored' : await ownerRefusal(env, owner) ?? 'missing'
}

/** An owner's check row (`FileOwner.check`): whether it has room, and for a learner's file the bytes they keep and their quota. */
type OwnerRoom = { room: number; used?: number; quota?: number }

/**
 * Why an owner may not hold a file now (`FileOwner.check`), or null when it may. An `upload` the browser sends, of its
 * kind and size, is also checked against the site's upload limit, read in the same round trip.
 */
async function ownerRefusal(env: Bindings, owner: FileOwner, upload: { kind: StoredFileKind; bytes: number } | null = null): Promise<FileRefusal | null> {
  const [checked, site] = await env.DB.batch<OwnerRoom | { uploadBytes: number }>(
    [owner.check, ...upload ? [env.DB.prepare(`SELECT ${siteLimit('upload_bytes')} AS uploadBytes`)] : []])
  const row = checked!.results[0] as OwnerRoom | undefined
  if (!row) return 'missing'
  if (upload) {
    const { uploadBytes } = site!.results[0] as { uploadBytes: number }
    const maxBytes = storedFileKinds[upload.kind].whole ? wholeUploadBytes(uploadBytes) : uploadBytes
    if (upload.bytes > maxBytes) return { maxBytes }
  }
  return row.room ? null : { files: { limit: row.quota!, used: row.used! } }
}

/**
 * The file a browser uploads as the request body, as its headers declare it: `Content-Type` its media type,
 * `Content-Length` its size and `X-Content-SHA256` the SHA-256 of its bytes in hex, with `fits` checking its first bytes
 * against the type; a bad request when the body or a header is missing.
 */
export function uploadedFile(c: RequestContext, fits: (type: string, head: string) => boolean): Extract<FileSource, { upload: unknown }> {
  const type = c.req.header('Content-Type')?.split(';')[0]?.trim() ?? ''
  const sha256 = c.req.header('X-Content-SHA256') ?? ''
  const bytes = Number(c.req.header('Content-Length'))
  if (!c.req.raw.body || !sha256Pattern.test(sha256) || !Number.isSafeInteger(bytes) || bytes < 1) return badRequest()
  return { upload: c.req.raw.body, file: { type, bytes, sha256, fits: head => fits(type, head) } }
}

/** A file's SHA-256 in hex, as an upload declares it. */
const sha256Pattern = /^[0-9a-f]{64}$/


/**
 * Streams the upload `body`, the file `file` declares, to R2 under `key` without holding it: its SHA-256, which R2
 * verifies, and its first bytes, checked against its type before R2 is asked to store anything (`checkedBody`). A retry
 * finds the same bytes under the key by their SHA-256 and reads no body; other bytes there throw `StoredFileConflict`.
 * Answers when the bytes were uploaded, or `invalid` when they are not of their type, or not as long or as hashed as
 * declared.
 */
async function storeUpload(env: Bindings, key: string, body: ReadableStream<Uint8Array>, file: StreamedFile): Promise<StoredBytes | 'invalid'> {
  const uploaded = await sameUpload(env, key, file.sha256)
  if (uploaded !== null) {
    await body.cancel()
    return uploaded
  }
  const checked = await checkedBody(body, file.bytes, file.fits)
  if (!checked) return 'invalid'
  let stored: R2Object | null
  try {
    stored = await env.FILES.put(key, checked, {
      onlyIf: new Headers({ 'If-None-Match': '*' }), sha256: file.sha256, httpMetadata: { contentType: file.type },
    })
  } catch {
    // The stream failed its length or its SHA-256, which R2 checked before keeping anything.
    return 'invalid'
  }
  const at = stored ? storedBytes(stored) : await sameUpload(env, key, file.sha256)
  if (at === null) throw new StoredFileConflict()
  return at
}

/** A file uploading in R2 multipart parts, as `beginParts` recorded it. */
export interface PartUpload {
  key: string
  uploadId: string
  /** The tag the Worker set on the R2 upload when it began it, by which a completed upload's object is known. */
  tag: string
  name: string
  type: string
  bytes: number
}

/** The parts a file of `bytes` takes, each of `partBytes` but the last, and the size of part `number` (from 1). */
export const partCount = (bytes: number, partBytes: number) => Math.ceil(bytes / partBytes)
const partSize = (bytes: number, partBytes: number, number: number) => Math.min(partBytes, bytes - (number - 1) * partBytes)

/** The multipart upload of `key` that `owner` (the kind's name for the file's owner) began, if any. */
export function partUpload(env: Bindings, key: string, owner: string) {
  return env.DB.prepare('SELECT key, upload_id AS uploadId, tag, name, type, bytes FROM stored_file_uploads WHERE key = ? AND owner = ?')
    .bind(key, owner).first<PartUpload>()
}

/**
 * Begins storing the file `file` (its name, media type and size) as the stored file `key` of `kind` in R2 multipart
 * parts, for the owner `owner` describes and names as `ownerName`: refuses before anything when the owner may not hold
 * it, it is past the site's upload limit or the key holds bytes already, then creates the R2 upload with a fresh tag and
 * records both (`stored_file_uploads`). Beginning again the same upload answers it as it is.
 */
export async function beginParts(env: Bindings, kind: StoredFileKind, key: string, ownerName: string,
  file: { name: string; type: string; bytes: number }, owner: FileOwner): Promise<'begun' | FileRefusal> {
  const refused = await ownerRefusal(env, owner, { kind, bytes: file.bytes })
  if (refused) return refused
  const existing = await partUpload(env, key, ownerName)
  if (existing) return existing.type === file.type && existing.bytes === file.bytes ? 'begun' : 'invalid'
  if (await heldBytes(env, key)) throw new StoredFileConflict()
  const tag = newId()
  const upload = await env.FILES.createMultipartUpload(key, { httpMetadata: { contentType: file.type }, customMetadata: { upload: tag } })
  const { meta } = await env.DB.prepare(`INSERT INTO stored_file_uploads (key, upload_id, tag, kind, owner, name, type, bytes, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(key) DO NOTHING`)
    .bind(key, upload.uploadId, tag, kind, ownerName, file.name, file.type, file.bytes, Date.now()).run()
  if (meta.changes) return 'begun'
  await upload.abort()
  return 'missing'
}

/**
 * Stores part `number` (from 1) of the upload `upload`, the request body `body` of exactly the part's size, while its
 * owner may still hold the file (`owner.check`); the first part's first bytes are checked against the file's type. Answers
 * R2's tag for the part, which the completion names; sending a part again replaces it.
 */
export async function storePart(env: Bindings, upload: PartUpload, partBytes: number, number: number, body: ReadableStream<Uint8Array>,
  length: number, fits: (head: string) => boolean, owner: FileOwner): Promise<{ partNumber: number; etag: string } | FileRefusal> {
  if (number > partCount(upload.bytes, partBytes) || length !== partSize(upload.bytes, partBytes, number)) return 'invalid'
  const refused = await ownerRefusal(env, owner)
  if (refused) return refused
  const bytes = number === 1 ? await checkedBody(body, length, fits) : body.pipeThrough(new FixedLengthStream(length))
  if (!bytes) return 'invalid'
  try {
    const part = await env.FILES.resumeMultipartUpload(upload.key, upload.uploadId).uploadPart(number, bytes)
    return { partNumber: part.partNumber, etag: part.etag }
  } catch {
    // The part failed its length.
    return 'invalid'
  }
}

/**
 * Completes the upload `upload` from its `parts` (R2's tags, by number), when its owner may still hold the file, and
 * claims the stored file with the owner's row, ending the upload's record in the same batch. A retry after R2 completed
 * the upload finds its object, known by the upload's tag; any other object under the key is not this upload's.
 */
export async function completeParts(env: Bindings, kind: StoredFileKind, upload: PartUpload, partBytes: number,
  parts: { partNumber: number; etag: string }[], owner: FileOwner): Promise<'stored' | FileRefusal> {
  if (parts.length !== partCount(upload.bytes, partBytes) || parts.some((part, index) => part.partNumber !== index + 1)) return 'invalid'
  const refused = await ownerRefusal(env, owner)
  if (refused) return refused
  let stored: R2Object | null
  try {
    stored = await env.FILES.resumeMultipartUpload(upload.key, upload.uploadId).complete(parts)
  } catch {
    stored = await env.FILES.head(upload.key)
    if (stored?.customMetadata?.upload !== upload.tag) return 'invalid'
  }
  if (stored.size !== upload.bytes) {
    await env.FILES.delete(upload.key)
    return 'invalid'
  }
  const ended = env.DB.prepare('DELETE FROM stored_file_uploads WHERE key = ?').bind(upload.key)
  return claimFor(env, kind, upload.key, storedBytes(stored), owner, [ended])
}

/** Aborts the upload `upload` and ends its record: its parts are gone, and its key may take a new upload. */
export async function abortParts(env: Bindings, upload: PartUpload) {
  await env.FILES.resumeMultipartUpload(upload.key, upload.uploadId).abort()
  await env.DB.prepare('DELETE FROM stored_file_uploads WHERE key = ? AND upload_id = ?').bind(upload.key, upload.uploadId).run()
}
