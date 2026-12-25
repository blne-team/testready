import { z } from 'zod'
import { materialFileLimits, materialLimits, materialSignatureFits, materialViewOf, type MaterialFile, type MaterialPartUpload, type UploadedPart } from '@testready/shared'
import { ownWorkPlace } from '../../access/sql/conditions'
import { me, ScopedRepository, withMe } from '../../access/repository'
import type { At, Needs, organizationRoute } from '../../access/routes'
import { allowed } from '../../access/sql/rule'
import { badRequest, fail, requestBodyLimit, type RequestContext } from '../../platform/web/http'
import { idParam, notFound, numberParam, parsed } from '../../platform/web/request'
import { fileStorageOf, fileStorageRoom, type FileUse } from '../../platform/storage/quotas'
import { claimed, claimedOtherwise, claimWindowStart, partCount, refusedFile, storedFiles, uploadedFile, type FileOwner, type FileRefusal } from '../../platform/storage/stored-objects'
import { transcribeOriginal, transcriptUpload } from './material-transcripts'

/**
 * Originals of materials, uploaded before the material that names them is saved. An original streams to R2 in one request,
 * or past `materialFileLimits.partBytes` in R2 multipart parts the browser sends one request each; either way the Worker
 * never holds the file, and it refuses what it can (size, name, format, the owner's room) before anything is stored. An
 * audio or video original may be transcribed afterwards (`material-transcripts.ts`).
 */

/** The body limit of one request of an original: the whole file, or one part of it. */
const fileUpload = requestBodyLimit(materialFileLimits.partBytes)
/**
 * The scope an original is uploaded to: a collection, or a member's own work in a learning, with the member's stored files
 * it counts toward (`files`).
 */
export type MaterialFileScope = { collectionId: string } | { learningId: string; files: FileUse }

/** An original as the browser declares it before sending it in parts (`POST …/uploads`). */
const partsBody = z.strictObject({
  name: z.string(), type: z.string(), bytes: z.int().min(1),
})
/** The parts of an upload as R2 tagged them, in order (`POST …/uploads/complete`). */
const completionBody = z.strictObject({
  parts: z.array(z.strictObject({ partNumber: z.int().min(1), etag: z.string().min(1).max(materialFileLimits.etagChars) })).min(1)
    .max(materialFileLimits.maxParts),
})

/** The file a request declares, read from its headers or body. */
interface DeclaredFile {
  name: string
  type: string
  bytes: number
}

class MaterialFiles extends ScopedRepository {
  constructor(private readonly c: RequestContext, private readonly at: MaterialFileScope) { super(c.get('scope')) }

  private get files() { return storedFiles(this.c) }

  /** The rows that own file `file` under `key` in this scope, as the stored-file protocol runs them. */
  private owner(key: string, file: DeclaredFile): FileOwner {
    const { at } = this
    const columns = 'organization_id, id, name, type'
    if ('collectionId' in at) {
      // ?3 is the key and ?4 the collection; the insert adds the file's details.
      const editable = `${allowed('content.write', '?4')} AND NOT ${claimedOtherwise('material_file', '?3')}
        AND NOT EXISTS (SELECT 1 FROM material_files other WHERE other.organization_id = ?1 AND other.id = ?3 AND other.collection_id IS NOT ?4)`
      return {
        check: this.prepare(`SELECT 1 AS room, ?4 AS holder WHERE ${editable}`, key, at.collectionId),
        insert: this.prepare(`INSERT INTO material_files (${columns}, collection_id) SELECT ?1, ?3, ?5, ?6, ?4
          WHERE ${editable} AND ${claimed('material_file', '?3')} ON CONFLICT DO NOTHING`, key, at.collectionId, file.name, file.type),
        written: this.db.prepare('SELECT 1 FROM material_files WHERE organization_id = ? AND id = ? AND collection_id = ?').bind(this.scope.organization, key, at.collectionId),
      }
    }
    // ?3 is the key and ?4 the learning; then the file's size and the start of the claim window, and its name and type.
    const args = [key, at.learningId, file.bytes, claimWindowStart()] as const
    const mine = `${allowed('personal.manage', me)} AND ${ownWorkPlace('?4')} AND NOT ${claimedOtherwise('material_file', '?3')}
      AND NOT EXISTS (SELECT 1 FROM material_files other WHERE other.organization_id = ?1 AND other.id = ?3 AND (other.owner_id IS NOT ${me} OR other.learning_id IS NOT ?4))`
    return {
      check: this.prepare(`${withMe} SELECT storage.room, storage.used, storage.quota, ${me} AS holder FROM ${fileStorageOf(at.files, me, '?6', '?5', '?3')} WHERE ${mine}`, ...args),
      insert: this.prepare(`${withMe} INSERT INTO material_files (${columns}, owner_id, learning_id) SELECT ?1, ?3, ?7, ?8, ${me}, ?4
        WHERE ${mine} AND ${fileStorageRoom(at.files, me, '?6', '?5', '?3')} AND ${claimed('material_file', '?3')} ON CONFLICT DO NOTHING`, ...args, file.name, file.type),
      written: this.prepare(`${withMe} SELECT 1 FROM material_files WHERE organization_id = ?1 AND id = ?3 AND owner_id = ${me} AND learning_id = ?4`, key, at.learningId),
    }
  }

  /**
   * Why an original the request declares cannot be stored, before anything is: a name past its limit
   * (`material_file_name_too_long`) or a type no material has (a bad request). Undefined when it may be; the stored-file
   * protocol then checks its size and its room.
   */
  private refusal({ name, type }: DeclaredFile) {
    if (name.length > materialLimits.fileName) return fail(this.c, 'material_file_name_too_long', 400)
    if (!materialViewOf(type)) return badRequest()
  }

  /** The answer to an original stored under `key`, or to why it was not. */
  private stored(result: 'stored' | FileRefusal, key: string, file: DeclaredFile) {
    return result === 'stored'
      ? this.c.json({ file: { id: key, ...file } satisfies MaterialFile }, 201)
      : refusedFile(this.c, result)
  }

  /**
   * `PUT …/material-files/:key?name=`: stores the request body, an original of at most `materialFileLimits.partBytes`
   * (`Content-Type` its media type, `Content-Length` its size, `X-Content-SHA256` the SHA-256 of its bytes in hex), under
   * `key` for `scope`, streamed to R2. Answers the stored file; a retry of the same bytes answers it again.
   */
  async upload(key: string) {
    const { c } = this
    const source = uploadedFile(c, materialSignatureFits)
    const file = { name: (c.req.query('name') ?? '').trim() || key, type: source.file.type, bytes: source.file.bytes }
    const refused = this.refusal(file)
    if (refused) return refused
    if (file.bytes > materialFileLimits.partBytes) return badRequest()
    return this.stored(await this.files.storeFor(this.owner(key, file), 'material_file', key, source), key, file)
  }

  /**
   * `POST …/material-files/:key/uploads`: begins storing an original larger than one request in R2 multipart parts, as
   * the body declares it, refusing it first as `upload` does. Answers how many parts to send.
   */
  async beginParts(key: string) {
    const { c } = this
    const declared = await parsed(c, partsBody)
    const file = { ...declared, name: declared.name.trim() || key }
    const refused = this.refusal(file)
    if (refused) return refused
    if (file.bytes <= materialFileLimits.partBytes) return badRequest()
    const begun = await this.files.beginParts(this.owner(key, file), key, file)
    return begun === 'begun'
      ? c.json({ parts: partCount(file.bytes, materialFileLimits.partBytes) } satisfies MaterialPartUpload, 201)
      : refusedFile(c, begun)
  }

  /** `PUT …/material-files/:key/uploads/parts/:number`: stores a part of the upload, the request body. Answers R2's tag for it. */
  async storePart(key: string, number: number) {
    const { c } = this
    const upload = await this.files.upload(key)
    if (!upload) return notFound(c)
    if (!c.req.raw.body) return badRequest()
    const part = await this.files.storePart(this.owner(key, upload), upload, materialFileLimits.partBytes, number, c.req.raw.body,
      numberParam(c.req.header('Content-Length'), 1), head => materialSignatureFits(upload.type, head))
    return typeof part === 'object' && 'etag' in part ? c.json(part satisfies UploadedPart) : refusedFile(c, part)
  }

  /**
   * `POST …/material-files/:key/uploads/complete`: completes the upload from its parts' tags and claims the original.
   * Answers the stored file, also to a retry once the upload completed.
   */
  async completeParts(key: string) {
    const { c } = this
    const { parts } = await parsed(c, completionBody)
    const upload = await this.files.upload(key)
    if (!upload) {
      const stored = await this.original(key)
      return stored ? c.json({ file: stored }, 201) : notFound(c)
    }
    return this.stored(await this.files.completeParts(this.owner(key, upload), 'material_file', upload, materialFileLimits.partBytes, parts), key,
      { name: upload.name, type: upload.type, bytes: upload.bytes })
  }

  /** `DELETE …/material-files/:key/uploads`: abandons the upload, dropping the parts sent. */
  async abortParts(key: string) {
    const upload = await this.files.upload(key)
    return upload && await this.files.abortParts(this.owner(key, upload), upload) ? this.c.body(null, 204) : notFound(this.c)
  }

  /** The original `key` stored in this scope, while the session may write there; null otherwise. */
  original(key: string) {
    const { at } = this
    const [mine, id] = 'collectionId' in at ? [`f.collection_id = ?4 AND ${allowed('content.write', '?4')}`, at.collectionId]
      : [`f.owner_id = ${me} AND f.learning_id = ?4 AND ${allowed('personal.manage', me)} AND ${ownWorkPlace('?4')}`, at.learningId]
    return this.prepare(`${withMe} SELECT f.id, f.name, f.type, s.bytes FROM material_files f JOIN stored_files s ON s.organization_id = f.organization_id AND s.key = f.id
      WHERE f.organization_id = ?1 AND f.id = ?3 AND ${mine}`, key, id).first<MaterialFile>()
  }
}

/**
 * Mounts the routes of a scope's originals under `files` (`…/material-files`, whose `:id` names the scope's collection or
 * learning), for sessions `needs` admits `where`: one upload, an upload in parts, and the transcription of an audio or
 * video original. Staff and readers read an original at `…/materials/:id/revisions/:revision/file`.
 */
export function materialFileRoutes(route: ReturnType<typeof organizationRoute>, files: string, needs: Needs, where: At, scope: (id: string) => MaterialFileScope) {
  const of = (c: RequestContext) => new MaterialFiles(c, scope(idParam(c, 'id')))
  const key = (c: RequestContext) => idParam(c, 'key')
  route('PUT', `${files}/:key`, needs, where, fileUpload, c => of(c).upload(key(c)))
  route('POST', `${files}/:key/uploads`, needs, where, c => of(c).beginParts(key(c)))
  route('PUT', `${files}/:key/uploads/parts/:number`, needs, where, fileUpload, c => of(c).storePart(key(c), numberParam(c.req.param('number'), 1)))
  route('POST', `${files}/:key/uploads/complete`, needs, where, requestBodyLimit(materialFileLimits.completionBytes), c => of(c).completeParts(key(c)))
  route('DELETE', `${files}/:key/uploads`, needs, where, c => of(c).abortParts(key(c)))
  route('POST', `${files}/:key/transcript`, needs, where, transcriptUpload, c => transcribeOriginal(c, () => of(c).original(key(c)), 'learningId' in scope(idParam(c, 'id'))))
}
