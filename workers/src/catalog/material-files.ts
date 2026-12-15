import { z } from 'zod'
import {
  clockText, materialFileLimits, materialLimits, materialSignatureFits, materialTranscriptBodyBytes, materialTranscriptLimits,
  materialViewOf, newId, speechClipDuration, speechClipFormat, transcribedView, type MaterialFile, type MaterialPartUpload,
  type MaterialTranscript, type UploadedPart,
} from '@testready/shared'
import { admitMedia, runMediaQueue, siteMedia, transcribeAudio, transcriptionTokens } from '../ai/capabilities'
import { mediaAllowance } from '../ai/learner-model'
import { collectionStaffAccess, liveAccount } from '../platform/access-sql'
import type { hostedRoute } from '../platform/authorization'
import type { Operation } from '../platform/policy'
import { badRequest, fail, requestBodyLimit, type RequestContext } from '../platform/http'
import { ownWorkLearning } from '../platform/learning-visibility'
import { AccountRepository, idParam, notFound, numberParam, parsed } from '../platform/request'
import { contentLanguage } from '../platform/site-languages'
import { fileStorageOf, fileStorageRoom, type FileUse } from '../platform/quotas'
import {
  abortParts, beginParts, claimed, claimedOtherwise, claimWindowStart, completeParts, partCount, partUpload, refusedFile,
  storeClaimedFile, storePart, uploadedFile, type FileOwner, type FileRefusal, type StoredFileKind,
} from '../platform/stored-objects'

/**
 * Originals of materials, uploaded before the material that names them is saved, and the transcripts of audio and video
 * originals. An original streams to R2 in one request, or past `materialFileLimits.partBytes` in R2 multipart parts the
 * browser sends one request each; either way the Worker never holds the file, and it refuses what it can (size, name,
 * format, the owner's room) before anything is stored. Transcription follows in rounds of clips the browser decodes from
 * the original (`materialTranscriptLimits`), each a request that stores nothing. An original is at most the site's
 * upload limit. A collection keeps any number of originals; a learner's count toward their stored files (`files`),
 * while their materials name them or within their claim window.
 */

/** The body limit of one request of an original: the whole file, or one part of it. */
const fileUpload = requestBodyLimit(materialFileLimits.partBytes)
/** The body limit of a transcription round. */
const transcriptUpload = requestBodyLimit(materialTranscriptBodyBytes, 'transcript_round_too_large')

/**
 * The scope an original is uploaded to: a collection, or a learner's own work in a learning, with the learner's stored
 * files it counts toward (`files`).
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

class MaterialFiles extends AccountRepository {
  constructor(private readonly c: RequestContext) { super(c) }

  /** How the scope's owner is named on an upload in parts: the collection, or the learner's own work in the learning. */
  private ownerName(scope: MaterialFileScope) {
    return 'collectionId' in scope ? `collection:${scope.collectionId}` : `learning:${scope.learningId}:${this.actor}`
  }

  /** The rows that own a file of `scope` under `key`, as the stored-file protocol runs them, with its claim kind. */
  private async owner(scope: MaterialFileScope, key: string, file: DeclaredFile): Promise<{ kind: StoredFileKind; owner: FileOwner }> {
    const columns = 'id, name, type'
    if ('collectionId' in scope) {
      // ?3 is the key and ?4 the collection; the insert adds the file's details.
      const reach = [...await this.args(), key, scope.collectionId] as const
      const editable = `SELECT id FROM collections WHERE id = ?4 AND ${liveAccount('?1', collectionStaffAccess('content.write', '?4'), '?2')}
        AND NOT EXISTS (SELECT 1 FROM material_files other WHERE other.id = ?3 AND other.collection_id IS NOT ?4)
        AND NOT ${claimedOtherwise('material_file', '?3')}`
      return {
        kind: 'material_file',
        owner: {
          check: this.db.prepare(`SELECT 1 AS room FROM (${editable})`).bind(...reach),
          insert: this.db.prepare(`INSERT INTO material_files (${columns}, collection_id) SELECT ?3, ?5, ?6, id FROM (${editable})
            WHERE ${claimed('material_file', '?3')} ON CONFLICT(id) DO NOTHING`).bind(...reach, file.name, file.type),
          written: this.db.prepare('SELECT 1 FROM material_files WHERE id = ? AND collection_id = ?').bind(key, scope.collectionId),
        },
      }
    }
    // ?3 is the learning for `ownWorkLearning`; ?4 the key, then the file's name, type and size and the start of the claim window.
    const ownArgs = [...await this.args(), scope.learningId, key, file.name, file.type, file.bytes, claimWindowStart()] as const
    const free = `NOT EXISTS (SELECT 1 FROM material_files other WHERE other.id = ?4 AND NOT (other.user_id = ?1 AND other.learning_id = ?3))
      AND NOT ${claimedOtherwise('own_material_file', '?4')}`
    return {
      kind: 'own_material_file',
      owner: {
        check: this.db.prepare(`SELECT storage.room, storage.used, storage.quota FROM (${ownWorkLearning}) g,
          ${fileStorageOf(scope.files, '?1', '?8', '?7', '?4')} WHERE ${free}`).bind(...ownArgs),
        insert: this.db.prepare(`INSERT INTO material_files (${columns}, user_id, learning_id) SELECT ?4, ?5, ?6, ?1, g.id
          FROM (${ownWorkLearning}) g WHERE ${free} AND ${fileStorageRoom(scope.files, '?1', '?8', '?7', '?4')}
          AND ${claimed('own_material_file', '?4')} ON CONFLICT(id) DO NOTHING`).bind(...ownArgs),
        written: this.db.prepare('SELECT 1 FROM material_files WHERE id = ? AND user_id = ? AND learning_id = ?').bind(key, this.actor, scope.learningId),
      },
    }
  }

  /**
   * Why an original the request declares cannot be stored, before anything is: a name past its limit
   * (`material_file_name_too_long`), a type no material has (a bad request), or audio or video while the site does not
   * transcribe (`ai_unavailable`). Undefined when it may be; the stored-file protocol then checks its size and its room.
   */
  private async refusal({ name, type }: DeclaredFile) {
    const { c } = this
    if (name.length > materialLimits.fileName) return fail(c, 'material_file_name_too_long', 400)
    const view = materialViewOf(type)
    if (!view) return badRequest()
    if (transcribedView(view) && !(await siteMedia(c)).transcription) return fail(c, 'ai_unavailable', 503)
  }

  /** The answer to an original stored under `key`, or to why it was not. */
  private stored(result: 'stored' | FileRefusal, key: string, file: DeclaredFile) {
    return result === 'stored'
      ? this.c.json({ file: { id: key, ...file } satisfies MaterialFile }, 201)
      : refusedFile(this.c, result, 'material_file_too_large')
  }

  /**
   * `PUT …/material-files/:key?name=`: stores the request body, an original of at most `materialFileLimits.partBytes`
   * (`Content-Type` its media type, `Content-Length` its size, `X-Content-SHA256` the SHA-256 of its bytes in hex), under
   * `key` for `scope`, streamed to R2. Answers the stored file; a retry of the same bytes answers it again.
   */
  async upload(scope: MaterialFileScope, key: string) {
    const { c } = this
    const source = uploadedFile(c, materialSignatureFits)
    const file = { name: (c.req.query('name') ?? '').trim() || key, type: source.file.type, bytes: source.file.bytes }
    const refused = await this.refusal(file)
    if (refused) return refused
    if (file.bytes > materialFileLimits.partBytes) return badRequest()
    const { kind, owner } = await this.owner(scope, key, file)
    return this.stored(await storeClaimedFile(c.env, kind, key, source, owner), key, file)
  }

  /**
   * `POST …/material-files/:key/uploads`: begins storing an original larger than one request in R2 multipart parts, as
   * the body declares it, refusing it first as `upload` does. Answers how many parts to send.
   */
  async beginParts(scope: MaterialFileScope, key: string) {
    const { c } = this
    const declared = await parsed(c, partsBody)
    const file = { ...declared, name: declared.name.trim() || key }
    const refused = await this.refusal(file)
    if (refused) return refused
    if (file.bytes <= materialFileLimits.partBytes) return badRequest()
    const { kind, owner } = await this.owner(scope, key, file)
    const begun = await beginParts(c.env, kind, key, this.ownerName(scope), file, owner)
    return begun === 'begun'
      ? c.json({ parts: partCount(file.bytes, materialFileLimits.partBytes) } satisfies MaterialPartUpload, 201)
      : refusedFile(c, begun, 'material_file_too_large')
  }

  /** The upload of `key` in parts this scope began, with the rows that own it; null when there is none. */
  private async partOwner(scope: MaterialFileScope, key: string) {
    const upload = await partUpload(this.c.env, key, this.ownerName(scope))
    return upload && { upload, ...await this.owner(scope, key, upload) }
  }

  /** `PUT …/material-files/:key/uploads/parts/:number`: stores a part of the upload, the request body. Answers R2's tag for it. */
  async storePart(scope: MaterialFileScope, key: string, number: number) {
    const { c } = this
    const found = await this.partOwner(scope, key)
    if (!found) return notFound(c)
    const { upload, owner } = found
    if (!c.req.raw.body) return badRequest()
    const part = await storePart(c.env, upload, materialFileLimits.partBytes, number, c.req.raw.body,
      numberParam(c.req.header('Content-Length'), 1), head => materialSignatureFits(upload.type, head), owner)
    return typeof part === 'object' && 'etag' in part ? c.json(part satisfies UploadedPart) : refusedFile(c, part, 'material_file_too_large')
  }

  /**
   * `POST …/material-files/:key/uploads/complete`: completes the upload from its parts' tags and claims the original.
   * Answers the stored file, also to a retry once the upload completed.
   */
  async completeParts(scope: MaterialFileScope, key: string) {
    const { c } = this
    const { parts } = await parsed(c, completionBody)
    const found = await this.partOwner(scope, key)
    if (!found) {
      const stored = await this.storedOriginal(scope, key)
      return stored ? c.json({ file: stored }, 201) : notFound(c)
    }
    const { upload, kind, owner } = found
    return this.stored(await completeParts(c.env, kind, upload, materialFileLimits.partBytes, parts, owner), key,
      { name: upload.name, type: upload.type, bytes: upload.bytes })
  }

  /** `DELETE …/material-files/:key/uploads`: abandons the upload, dropping the parts sent. */
  async abortParts(scope: MaterialFileScope, key: string) {
    const found = await this.partOwner(scope, key)
    if (!found || await found.owner.check.first() === null) return notFound(this.c)
    await abortParts(this.c.env, found.upload)
    return this.c.body(null, 204)
  }

  /** The original `key` stored for `scope`, while the account may write there; null otherwise. */
  private async storedOriginal(scope: MaterialFileScope, key: string) {
    // ?3 is the collection or the learning (as `ownWorkLearning` binds it), ?4 the key.
    const where = 'collectionId' in scope
      ? `f.collection_id = ?3 AND ${liveAccount('?1', collectionStaffAccess('content.write', '?3'), '?2')}`
      : `f.user_id = ?1 AND f.learning_id = ?3 AND f.learning_id IN (${ownWorkLearning})`
    return this.db.prepare(`SELECT f.id, f.name, f.type, s.bytes FROM material_files f JOIN stored_files s ON s.key = f.id WHERE f.id = ?4 AND ${where}`)
      .bind(...await this.args(), 'collectionId' in scope ? scope.collectionId : scope.learningId, key).first<MaterialFile>()
  }

  /**
   * `POST …/material-files/:key/transcript`: transcribes a round of the audio or video original `key`, a multipart form of
   * speech clips (`clip`, at most `materialTranscriptLimits.roundSegments`, each at most `segmentMs`) with the moment each
   * starts (`start`, in milliseconds), in the site's content language, `concurrency` clips at a time. Answers a section for
   * each clip with words. It stores nothing; the browser saves the sections with the material. Everything that can refuse
   * the round does so before any provider hears it: its size, an original out of reach or not audio or video, a site
   * without transcription (`ai_unavailable`), the account's AI burst limit (`rate_limited`), and for a learner's own
   * material their daily allowance (`ai_daily_limit`), which the round then counts toward.
   */
  async transcribe(scope: MaterialFileScope, key: string) {
    const { c } = this
    if (c.req.header('Content-Type')?.split(';')[0]?.trim() !== 'multipart/form-data') return badRequest()
    const form = await c.req.raw.formData().catch(badRequest)
    const clips = form.getAll('clip')
    const starts = form.getAll('start').map(value => typeof value === 'string' && /^\d{1,12}$/.test(value) ? Number(value) : NaN)
    if (clips.length > materialTranscriptLimits.roundSegments) return fail(c, 'transcript_round_too_large', 413)
    if (!clips.length || clips.length !== starts.length || starts.some((start, index) => !Number.isSafeInteger(start) || start < (starts[index - 1] ?? 0))
      || clips.some(clip => !(clip instanceof File))) return badRequest()
    const audio = await Promise.all((clips as File[]).map(async clip => new Uint8Array(await clip.arrayBuffer())))
    const durations = audio.map(speechClipDuration)
    if (durations.some(duration => duration === undefined)) return badRequest()
    if (durations.some(duration => duration! > materialTranscriptLimits.segmentMs + speechClipFormat.frameMs)) return fail(c, 'transcript_clip_too_long', 400)
    const original = await this.storedOriginal(scope, key)
    if (!original) return notFound(c)
    if (!transcribedView(materialViewOf(original.type) ?? 'text')) return badRequest()
    const setting = (await siteMedia(c)).transcription
    if (!setting) return fail(c, 'ai_unavailable', 503)
    const allowance = 'learningId' in scope ? await mediaAllowance(c.env, this.actor) : null
    if (allowance === 'ai_daily_limit') return fail(c, allowance, 429)
    const transcription = await admitMedia(c, setting)
    if (!transcription) return fail(c, 'rate_limited', 429)
    const locale = (await contentLanguage(c.env.DB)).code
    const texts: string[] = []
    const failure = await runMediaQueue([...audio.keys()], materialTranscriptLimits.concurrency, async index => {
      texts[index] = (await transcribeAudio(transcription, { audio: audio[index]!, locale, abortSignal: c.req.raw.signal })).trim()
    })
    if (failure) throw failure.error
    await allowance?.record(texts.reduce((sum, text, index) => sum + transcriptionTokens(durations[index]!, text), 0))
    return c.json({
      sections: starts.flatMap((start, index) => texts[index] ? [{ id: newId(), locator: clockText(start), text: texts[index], format: 'plain' as const, start }] : []),
    } satisfies MaterialTranscript)
  }
}

/**
 * Mounts the routes of a scope's originals under `files` (`…/material-files`, whose `:id` names the scope's collection or
 * learning), for accounts with `operation`: one upload, an upload in parts, and the transcription of an audio or video
 * original. Staff and readers read an original at `/catalog/materials/:id/revisions/:revision/file`.
 */
export function materialFileRoutes(route: ReturnType<typeof hostedRoute>, files: string, operation: Operation,
  scope: (id: string) => MaterialFileScope) {
  const of = (c: RequestContext) => ({ files: new MaterialFiles(c), scope: scope(idParam(c, 'id')), key: idParam(c, 'key') })
  route('PUT', `${files}/:key`, operation, fileUpload, c => {
    const { files, scope, key } = of(c)
    return files.upload(scope, key)
  })
  route('POST', `${files}/:key/uploads`, operation, c => {
    const { files, scope, key } = of(c)
    return files.beginParts(scope, key)
  })
  route('PUT', `${files}/:key/uploads/parts/:number`, operation, fileUpload, c => {
    const { files, scope, key } = of(c)
    return files.storePart(scope, key, numberParam(c.req.param('number'), 1))
  })
  route('POST', `${files}/:key/uploads/complete`, operation, requestBodyLimit(materialFileLimits.completionBytes), c => {
    const { files, scope, key } = of(c)
    return files.completeParts(scope, key)
  })
  route('DELETE', `${files}/:key/uploads`, operation, c => {
    const { files, scope, key } = of(c)
    return files.abortParts(scope, key)
  })
  route('POST', `${files}/:key/transcript`, operation, transcriptUpload, c => {
    const { files, scope, key } = of(c)
    return files.transcribe(scope, key)
  })
}
