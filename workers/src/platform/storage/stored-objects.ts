import { wholeUploadBytes, newId, rasterImageType, storedFileLimits, workerLimits, type QuotaUse } from '@testready/shared'
import { hexOf } from '../crypto/digest'
import { badRequest, fail, requestBodyLimit, StoredFileConflict, type Bindings, type RequestContext } from '../web/http'
import { siteLimit } from './quotas'
import { notFound } from '../web/request'

/**
 * Stored files: the one protocol by which every file the Worker keeps is stored, claimed, served and swept (`StoredFiles`),
 * in one private R2 bucket (`FILES`) with one D1 claim table (`stored_files`: organization, key, kind, size, upload time).
 *
 * - Key: a fresh key that never names other bytes: a new UUIDv7 for an uploaded or generated file, or the content hash of
 *   what decides a content-addressed file. Claimed bytes never change under their key. An object's name in R2 is the
 *   organization's id and the key (`objectName`), so organizations share no file and one's objects list together.
 * - Order: the bytes are stored first, by a conditional put that never replaces bytes a key holds, then, in the batch
 *   that needs them, the claim (`claim`, only while the bytes are within their claim window, so no sweep has judged them
 *   yet) and the kind's own row, which names the key (`claimed`) with its owner and the kind's fields. A file one owner
 *   stores under a key it chose goes through `storeFor`, which runs this order with the owner's rows.
 * - Sources: bytes the Worker made (a model's image, a narration clip) are stored as they are (`store`). A file the
 *   browser uploads is streamed to R2 without the Worker holding it (`uploadedFile`), or past one request sent in R2
 *   multipart parts (`beginParts`, `storePart`, `completeParts`). A file sent in one request declares its SHA-256, computed
 *   in the browser and verified by R2 as it stores the bytes, which recognises a retry of the same bytes and refuses other
 *   bytes under the key. A file sent in parts declares no hash: R2 verifies no whole-file checksum of a multipart object,
 *   so its bytes are only what the Worker streamed as its parts, each of its declared size and the first of its type, and
 *   a retry of its completion recognises the object by the upload's own tag (`stored_file_uploads.tag`), which the
 *   Worker set on the upload when it began it. The Worker hashes bytes it makes or receives whole (a model's image, a
 *   narration clip, an agent's inline image or animation), never a browser's upload. An upload is at most the
 *   organization's upload limit (`SiteLimitValues.uploadBytes`; a file uploaded in one request also `wholeUploadBytes`).
 * - Room: an owner whose files count toward a member's stored files checks the member's file quota (`fileStorageOf`)
 *   before the bytes are stored and again as its row is written.
 * - Expiry: bytes whose claim window passed with no claim naming them have expired; no claim will ever name them, and
 *   storing the key again replaces them (a delete, then the same conditional put), for every kind, so bytes stored but
 *   never claimed (a crashed request) do not hold their key until the sweep.
 * - Serving: `serve` serves the key the kind's access check answered.
 * - Sweeping: `sweepStoredFiles` deletes the claims past their window that nothing uses, with the kinds' rows naming them,
 *   then the objects past the window that no claim names, a bounded part of R2's listing each daily run.
 */
const kinds = ['question_image', 'material_file', 'lecture_media', 'narration_clip', 'conversation_picture'] as const
export type StoredFileKind = typeof kinds[number]

/** The name in R2 of the file `key` of organization `organization`; `fileOf` reads it back. */
const objectName = (organization: string, key: string) => `${organization}/${key}`
const fileOf = (name: string) => name.split('/') as [organization: string, key: string]

/** The media type of a supported raster image from its bytes, held whole by the Worker: a model's image, an agent's inline image. */
export function rasterImageContentType(bytes: Uint8Array) {
  const type = rasterImageType(String.fromCharCode(...bytes.subarray(0, 12)))
  return type ? `image/${type}` : undefined
}

/**
 * The body limit of a route that uploads a stored file in one request: one request's body (`workerLimits.requestBytes`),
 * else `file_too_large`; the stored-file protocol refuses a file past the organization's upload limit before storing it.
 */
export const wholeUpload = requestBodyLimit(workerLimits.requestBytes, 'file_too_large')

/** The start of the claim window now: a claim may still be written for bytes uploaded since, and the sweep judges only older objects. */
export const claimWindowStart = () => Date.now() - storedFileLimits.claimMs

/** SQL: the organization's stored file `key` (a SQL expression) was uploaded at or after `windowStart`, the claim window's start (`claimWindowStart`). */
export const inClaimWindow = (key: string, windowStart: string) =>
  `(SELECT file.created_at FROM stored_files file WHERE file.organization_id = ?1 AND file.key = ${key}) >= ${windowStart}`

/**
 * Why a file was not stored: its bytes are not of its kind; its owner is out of reach or the key is another's; it is
 * larger than the organization's upload limit (`maxBytes`); or it would take a member past their file quota (`files`, the
 * quota and the bytes they keep).
 */
export type FileRefusal = 'invalid' | 'missing' | { maxBytes: number } | { files: QuotaUse }

/**
 * The rows that own a file an owner stores under a key it chose, as `storeFor` runs them. `check` selects a row while the
 * owner may hold the file (in reach, and the key neither another owner's nor `claimedOtherwise`): `room` says whether the
 * owner has room for it, `1` for an owner that keeps any number of files, else the member's file quota with the file
 * (`fileStorageOf`), with its `used` and `quota` columns; and `holder`, for a file that may come in parts, is the id of the
 * collection or member it belongs to. `insert` writes the kind's row naming the key, guarded as `check` is and by the
 * claim (`claimed`); `written` selects that row. `with` go in the same batch, such as an audit entry.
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

/** The answer to a file that was not stored. */
export function refusedFile(c: RequestContext, refusal: FileRefusal) {
  if (refusal === 'invalid') return badRequest()
  if (refusal === 'missing') return notFound(c)
  return 'maxBytes' in refusal ? fail(c, 'file_too_large', 413, refusal) : fail(c, 'file_storage_limit', 409, refusal.files)
}

/** Bytes stored under a key: when they were uploaded, which starts their claim window, and their size. */
export interface StoredBytes {
  uploaded: number
  bytes: number
  /** What was stored with the bytes about them (`store`), which so belongs to these bytes and no other take. */
  metadata: Record<string, string>
}
const storedBytes = (object: R2Object): StoredBytes => ({ uploaded: object.uploaded.getTime(), bytes: object.size, metadata: object.customMetadata ?? {} })

/** SQL: the organization's stored file `key` (a SQL expression) is claimed as `kind`, so a row of the kind may name it. */
export const claimed = (kind: StoredFileKind, key: string) =>
  `EXISTS (SELECT 1 FROM stored_files stored WHERE stored.organization_id = ?1 AND stored.key = ${key} AND stored.kind = '${kind}')`
/** SQL: the organization's stored file `key` (a SQL expression) is claimed as another kind than `kind`. */
export const claimedOtherwise = (kind: StoredFileKind, key: string) =>
  `EXISTS (SELECT 1 FROM stored_files stored WHERE stored.organization_id = ?1 AND stored.key = ${key} AND stored.kind != '${kind}')`

/**
 * The daily sweep of every stored file. Aborts the multipart uploads left unfinished past their claim window
 * (`beginParts`); deletes the claims past their claim window that nothing uses, where `used` gives each kind's SQL
 * condition on the claim `file` of any organization, and with them the kinds' rows naming them; then the objects past the
 * window that no claim names, one listing page at a time, at most `storedFileLimits.sweptListings` pages a run from the
 * object the last run stopped at (`stored_file_sweep`), so a run stays within its subrequests however many objects R2
 * holds; once a listing ends, the next run starts again from the first. A claim is written only within its object's window, so an
 * object the sweep finds unclaimed is never claimed again.
 */
export async function sweepStoredFiles(env: Bindings, used: Record<StoredFileKind, string>) {
  const settled = claimWindowStart()
  const [uploads, position] = await env.DB.batch([
    env.DB.prepare('SELECT organization_id AS organization, key, upload_id AS uploadId FROM stored_file_uploads WHERE created_at < ? ORDER BY created_at LIMIT ?')
      .bind(settled, storedFileLimits.sweptUploads),
    env.DB.prepare('SELECT after FROM stored_file_sweep'),
  ])
  const stale = uploads!.results as { organization: string; key: string; uploadId: string }[]
  // An upload R2 no longer has (completed, or aborted already) fails its abort; its record ends all the same, and parts
  // an abort left behind R2 removes itself with the upload after 7 days, so no upload stops the sweep.
  await Promise.all(stale.map(({ organization, key, uploadId }) => env.FILES.resumeMultipartUpload(objectName(organization, key), uploadId).abort()
    .catch((error: unknown) => console.warn('TestReady multipart abort failed', { key, error: String(error) }))))
  if (stale.length) {
    await env.DB.prepare(`DELETE FROM stored_file_uploads WHERE upload_id IN (SELECT value FROM json_each(?1)) AND created_at < ?2`)
      .bind(JSON.stringify(stale.map(row => row.uploadId)), settled).run()
  }
  await env.DB.prepare(`DELETE FROM stored_files AS file WHERE file.created_at < ?1 AND NOT (CASE file.kind
    ${kinds.map(kind => `WHEN '${kind}' THEN ${used[kind]}`).join('\n    ')} END)`).bind(settled).run()
  // R2's objects are listed in key order from where the last run stopped, at most `sweptListings` pages a run.
  let after = (position!.results[0] as { after: string | null }).after
  for (let listed = 0; listed < storedFileLimits.sweptListings; listed++) {
    const page = await env.FILES.list(after === null ? {} : { startAfter: after })
    const names = page.objects.filter(object => object.uploaded.getTime() < settled).map(object => object.key)
    if (names.length) {
      const { results } = await env.DB.prepare(`SELECT organization_id AS organization, key FROM stored_files
        WHERE (organization_id, key) IN (SELECT json_extract(value, '$[0]'), json_extract(value, '$[1]') FROM json_each(?1))`)
        .bind(JSON.stringify(names.map(fileOf))).all<{ organization: string; key: string }>()
      const claimedNames = new Set(results.map(row => objectName(row.organization, row.key)))
      const unclaimed = names.filter(name => !claimedNames.has(name))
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

/** An owner's check row (`FileOwner.check`): whose the file is, whether it has room, and for a member's file the bytes they keep and their quota. */
type OwnerRow = { holder?: string; room: number; used?: number; quota?: number }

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

/** A file uploading in R2 multipart parts, as `beginParts` recorded it. */
export interface PartUpload {
  key: string
  /** The collection or member the file belongs to (`FileOwner.check`), whose owner alone may go on with it. */
  holder: string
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

/** The stored files of the organization the request `c` acts in. */
export const storedFiles = (c: RequestContext) => new StoredFiles(c.env, c.get('scope').organization)

/** The stored files of one organization. */
export class StoredFiles {
  constructor(private readonly env: Pick<Bindings, 'DB' | 'FILES'>, private readonly organization: string) {}

  /** A statement with the organization as ?1; its own arguments follow from ?2. */
  private prepare(sql: string, ...args: unknown[]) {
    return this.env.DB.prepare(sql).bind(this.organization, ...args)
  }
  private name(key: string) { return objectName(this.organization, key) }

  /**
   * Stores the file `source` gives as the stored file `key` of `kind`, for the owner `owner` describes: refuses before
   * storing when the owner may not hold it, then stores the bytes (`store`, or for an upload `storeUpload`), claims them
   * and writes the owner's row in one batch, which rechecks the owner; when that wrote nothing, answers why. An upload's
   * other bytes under the key throw `StoredFileConflict`; a retry of the same upload succeeds.
   */
  async storeFor(owner: FileOwner, kind: StoredFileKind, key: string, source: FileSource): Promise<'stored' | FileRefusal> {
    if ('bytes' in source && !source.contentType) return 'invalid'
    const { refused } = await this.checked(owner, 'bytes' in source ? null : { bytes: source.file.bytes, whole: true })
    if (refused) return refused
    const stored = 'bytes' in source ? await this.store(key, source.bytes, source.contentType!) : await this.storeUpload(key, source.upload, source.file)
    return stored === 'invalid' ? stored : this.claimFor(owner, kind, key, stored)
  }

  /**
   * The object stored under `key` has expired: its claim window passed while no claim named it, so no claim ever will, and
   * new bytes for the key replace it.
   */
  private async expired(key: string, object: R2Object) {
    return object.uploaded.getTime() < claimWindowStart()
      && !await this.prepare('SELECT 1 FROM stored_files WHERE organization_id = ?1 AND key = ?2', key).first()
  }

  /**
   * Stores `bytes` the Worker made, of `contentType`, under `key`, unless the key holds them already: the Worker names what
   * it makes by a fresh id or by what decides its bytes (a narration clip's content), so bytes under the key are these and
   * are kept. An expired object (`expired`) is deleted and replaced through the same conditional put, so a concurrent store
   * of the key still finds one take. `metadata` is stored with the bytes. Answers the bytes stored, with theirs.
   */
  async store(key: string, bytes: Uint8Array | ArrayBuffer, contentType: string, metadata: Record<string, string> = {}): Promise<StoredBytes> {
    const put = () => this.env.FILES.put(this.name(key), bytes, { onlyIf: new Headers({ 'If-None-Match': '*' }), httpMetadata: { contentType }, customMetadata: metadata })
    const stored = await put() ?? await this.held(key) ?? await put() ?? await this.held(key)
    if (!stored) throw new StoredFileConflict()
    return storedBytes(stored)
  }

  /** The object under `key`, or null when it holds nothing or bytes that expired (deleted here, so the key takes new bytes). */
  private async held(key: string) {
    const existing = await this.env.FILES.head(this.name(key))
    if (!existing || !await this.expired(key, existing)) return existing
    await this.env.FILES.delete(this.name(key))
    return null
  }

  /**
   * The bytes stored under `key`; null when nothing is stored there or the object there has expired, so storing the key's
   * bytes replaces it.
   */
  async stored(key: string) {
    const object = await this.env.FILES.head(this.name(key))
    return object && !await this.expired(key, object) ? storedBytes(object) : null
  }

  /**
   * The claims of stored `files` of `kind`, for the batch that writes the kind's rows naming them: each is claimed with its
   * size while its bytes are within their claim window, and a key claimed already keeps its claim.
   */
  claim(kind: StoredFileKind, files: (Pick<StoredBytes, 'uploaded' | 'bytes'> & { key: string })[]) {
    return this.prepare(`INSERT INTO stored_files (organization_id, key, kind, bytes, created_at)
      SELECT ?1, json_extract(value, '$.key'), ?2, json_extract(value, '$.bytes'), json_extract(value, '$.uploaded') FROM json_each(?3)
      WHERE json_extract(value, '$.uploaded') >= ?4 ON CONFLICT DO NOTHING`,
    kind, JSON.stringify(files.map(({ key, uploaded, bytes }) => ({ key, uploaded, bytes }))), claimWindowStart())
  }

  /** Claims the stored file `key` of `kind`, `stored`, and writes the owner's row naming it, in one batch; why not, when it wrote nothing. */
  private async claimFor(owner: FileOwner, kind: StoredFileKind, key: string, stored: StoredBytes, also: D1PreparedStatement[] = []) {
    const results = await this.env.DB.batch([this.claim(kind, [{ key, ...stored }]), owner.insert, ...owner.with ?? [], ...also, owner.written])
    return results.at(-1)!.results.length ? 'stored' : (await this.checked(owner)).refused ?? 'missing'
  }

  /**
   * Whether an owner may hold a file now (`FileOwner.check`), whose it is, and why not when it may not. An `upload` the
   * browser sends, `whole` in one request or in parts, is also checked against the organization's upload limit, read in the
   * same round trip.
   */
  private async checked(owner: FileOwner, upload: { bytes: number; whole: boolean } | null = null): Promise<{ holder?: string; refused: FileRefusal | null }> {
    const [rows, limits] = await this.env.DB.batch<OwnerRow | { uploadBytes: number }>(
      [owner.check, ...upload ? [this.prepare(`SELECT ${siteLimit('upload_bytes')} AS uploadBytes`)] : []])
    const row = rows!.results[0] as OwnerRow | undefined
    if (!row) return { refused: 'missing' }
    const { holder } = row
    if (upload) {
      const { uploadBytes } = limits!.results[0] as { uploadBytes: number }
      const maxBytes = upload.whole ? wholeUploadBytes(uploadBytes) : uploadBytes
      if (upload.bytes > maxBytes) return { holder, refused: { maxBytes } }
    }
    return { holder, refused: row.room ? null : { files: { limit: row.quota!, used: row.used! } } }
  }

  /**
   * The bytes under `key` if R2 verified them as `sha256`'s when it stored them, which a retry of the same upload finds; null
   * when the key holds nothing or bytes that expired. Other bytes, a multipart object's among them, throw `StoredFileConflict`.
   */
  private async sameUpload(key: string, sha256: string) {
    const existing = await this.held(key)
    if (!existing) return null
    if (hexOf(existing.checksums.sha256 ?? new ArrayBuffer(0)) !== sha256) throw new StoredFileConflict()
    return storedBytes(existing)
  }

  /**
   * Streams the upload `body`, the file `file` declares, to R2 under `key` without holding it: its SHA-256, which R2
   * verifies, and its first bytes, checked against its type before R2 is asked to store anything (`checkedBody`). A retry
   * finds the same bytes under the key by their SHA-256 and reads no body; other bytes there throw `StoredFileConflict`.
   * Answers the bytes stored, or `invalid` when they are not of their type, or not as long or as hashed as declared.
   */
  private async storeUpload(key: string, body: ReadableStream<Uint8Array>, file: StreamedFile): Promise<StoredBytes | 'invalid'> {
    const uploaded = await this.sameUpload(key, file.sha256)
    if (uploaded !== null) {
      await body.cancel()
      return uploaded
    }
    const checked = await checkedBody(body, file.bytes, file.fits)
    if (!checked) return 'invalid'
    let stored: R2Object | null
    try {
      stored = await this.env.FILES.put(this.name(key), checked, {
        onlyIf: new Headers({ 'If-None-Match': '*' }), sha256: file.sha256, httpMetadata: { contentType: file.type },
      })
    } catch {
      // The stream failed its length or its SHA-256, which R2 checked before keeping anything.
      return 'invalid'
    }
    const at = stored ? storedBytes(stored) : await this.sameUpload(key, file.sha256)
    if (at === null) throw new StoredFileConflict()
    return at
  }

  /** The multipart upload of `key`, if one is under way; each request to it checks that its owner still may (`PartUpload.holder`). */
  upload(key: string) {
    return this.prepare(`SELECT key, holder_id AS holder, upload_id AS uploadId, tag, name, type, bytes FROM stored_file_uploads
      WHERE organization_id = ?1 AND key = ?2`, key).first<PartUpload>()
  }

  /** Why `owner` may not go on with the upload `upload` now: it is another's, or as for any file (`checked`). */
  private async refusedPart(owner: FileOwner, upload: PartUpload) {
    const { holder, refused } = await this.checked(owner)
    return refused ?? (holder === upload.holder ? null : 'missing')
  }

  /**
   * Begins storing the file `file` (its name, media type and size) as the stored file `key` in R2 multipart parts, for the
   * owner `owner` describes: refuses before anything when the owner may not hold it, it is past the organization's upload
   * limit or the key holds bytes already, then creates the R2 upload with a fresh tag and records both
   * (`stored_file_uploads`). Beginning again the same upload answers it as it is.
   */
  async beginParts(owner: FileOwner, key: string, file: { name: string; type: string; bytes: number }): Promise<'begun' | FileRefusal> {
    const { holder, refused } = await this.checked(owner, { bytes: file.bytes, whole: false })
    if (refused) return refused
    const existing = await this.upload(key)
    if (existing) return existing.holder !== holder ? 'missing' : existing.type === file.type && existing.bytes === file.bytes ? 'begun' : 'invalid'
    if (await this.held(key)) throw new StoredFileConflict()
    const tag = newId()
    const upload = await this.env.FILES.createMultipartUpload(this.name(key), { httpMetadata: { contentType: file.type }, customMetadata: { upload: tag } })
    const recorded = await this.prepare(`INSERT INTO stored_file_uploads (organization_id, key, upload_id, tag, holder_id, name, type, bytes, created_at)
      VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9) ON CONFLICT DO NOTHING RETURNING key`,
    key, upload.uploadId, tag, holder, file.name, file.type, file.bytes, Date.now()).first()
    if (recorded) return 'begun'
    await upload.abort()
    return 'missing'
  }

  /**
   * Stores part `number` (from 1) of the upload `upload`, the request body `body` of exactly the part's size, while its
   * owner may still hold the file; the first part's first bytes are checked against the file's type. Answers R2's tag for
   * the part, which the completion names; sending a part again replaces it.
   */
  async storePart(owner: FileOwner, upload: PartUpload, partBytes: number, number: number, body: ReadableStream<Uint8Array>,
    length: number, fits: (head: string) => boolean): Promise<{ partNumber: number; etag: string } | FileRefusal> {
    if (number > partCount(upload.bytes, partBytes) || length !== partSize(upload.bytes, partBytes, number)) return 'invalid'
    const refused = await this.refusedPart(owner, upload)
    if (refused) return refused
    const bytes = number === 1 ? await checkedBody(body, length, fits) : body.pipeThrough(new FixedLengthStream(length))
    if (!bytes) return 'invalid'
    try {
      const part = await this.env.FILES.resumeMultipartUpload(this.name(upload.key), upload.uploadId).uploadPart(number, bytes)
      return { partNumber: part.partNumber, etag: part.etag }
    } catch {
      // The part failed its length.
      return 'invalid'
    }
  }

  /**
   * Completes the upload `upload` of a file of `kind` from its `parts` (R2's tags, by number), when its owner may still hold
   * the file, and claims the stored file with the owner's row, ending the upload's record in the same batch. A retry after
   * R2 completed the upload finds its object, known by the upload's tag; any other object under the key is not this upload's.
   */
  async completeParts(owner: FileOwner, kind: StoredFileKind, upload: PartUpload, partBytes: number,
    parts: { partNumber: number; etag: string }[]): Promise<'stored' | FileRefusal> {
    if (parts.length !== partCount(upload.bytes, partBytes) || parts.some((part, index) => part.partNumber !== index + 1)) return 'invalid'
    const refused = await this.refusedPart(owner, upload)
    if (refused) return refused
    let stored: R2Object | null
    try {
      stored = await this.env.FILES.resumeMultipartUpload(this.name(upload.key), upload.uploadId).complete(parts)
    } catch {
      stored = await this.env.FILES.head(this.name(upload.key))
      if (stored?.customMetadata?.upload !== upload.tag) return 'invalid'
    }
    if (stored.size !== upload.bytes) {
      await this.env.FILES.delete(this.name(upload.key))
      return 'invalid'
    }
    return this.claimFor(owner, kind, upload.key, storedBytes(stored), [this.ended(upload)])
  }

  private ended(upload: PartUpload) {
    return this.prepare('DELETE FROM stored_file_uploads WHERE organization_id = ?1 AND key = ?2 AND upload_id = ?3', upload.key, upload.uploadId)
  }

  /** Aborts the upload `upload` of the file `owner` describes and ends its record: its parts are gone, and its key may take a new upload. Whether it did. */
  async abortParts(owner: FileOwner, upload: PartUpload) {
    if ((await this.checked(owner)).holder !== upload.holder) return false
    await this.env.FILES.resumeMultipartUpload(this.name(upload.key), upload.uploadId).abort()
    await this.ended(upload).run()
    return true
  }

  /** The bytes of a small stored file and their media type, for a request that sends them on, such as a picture for a model; null when it is gone. */
  async read(key: string) {
    const object = await this.env.FILES.get(this.name(key))
    return object && { bytes: new Uint8Array(await object.arrayBuffer()), type: object.httpMetadata?.contentType ?? '' }
  }

  /** Deletes the bytes of files whose claims are gone already, sooner than the sweep would. */
  async discard(keys: readonly string[]) {
    if (keys.length) await this.env.FILES.delete(keys.map(key => this.name(key)))
  }

  /**
   * Serves the stored file `key` once its kind's access check in SQL has answered it, with HEAD and byte ranges so players
   * can seek and read pages without fetching the whole file. A missing object is `not_found`. The browser keeps nothing of
   * a member's own file (`personal`), so nothing of theirs stays after sign-out, and may keep a private copy of any other,
   * whose bytes never change under their key, also after its reader loses access. The browser never sniffs another type
   * from the bytes, and a file with a `download` name is saved under it rather than shown, so a stored document (HTML among
   * them) never runs as a page of the site.
   */
  async serve(c: RequestContext, key: string, { personal, download }: { personal: boolean; download?: string }) {
    const [bucket, name] = [this.env.FILES, this.name(key)]
    const ranged = c.req.header('Range') && !c.req.header('If-Range')
    const headers = new Headers({
      'Accept-Ranges': 'bytes',
      'Cache-Control': personal ? 'private, no-store' : `private, max-age=${storedFileLimits.cacheSeconds}, immutable`,
      'X-Content-Type-Options': 'nosniff',
      ...download !== undefined && { 'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(download)}` },
    })
    if (c.req.method === 'HEAD') {
      const object = await bucket.head(name)
      if (!object) return notFound(c)
      object.writeHttpMetadata(headers)
      headers.set('Content-Length', String(object.size))
      headers.set('ETag', object.httpEtag)
      return new Response(null, { headers })
    }
    let object: R2ObjectBody | null
    try {
      object = await bucket.get(name, ranged ? { range: c.req.raw.headers } : undefined)
    } catch (error) {
      // R2 reports a range outside the object as error 10039.
      if (!(error instanceof Error) || !error.message.endsWith('(10039)')) throw error
      const head = await bucket.head(name)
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
}
