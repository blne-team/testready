import { boardImageLimits, lectureImageLimits } from '@testready/shared'
import { badRequest, requestBodyLimit, type Bindings, type RequestContext } from '../platform/http'
import { keysFound, rasterImageContentType, serveStoredObject, sweepBucket } from '../platform/stored-objects'
import { boardKinds, type BoardKind } from './board-kinds'
import { claimedLectureImages, expiredLectureImages, lectureShows } from './lecture-images'
import { AccountRepository, idParam, notFound } from '../platform/request'

export const boardImageUpload = requestBodyLimit(boardImageLimits.bytes)

/** Board image `i` among the learner's own items on its board. Ids are UUIDs, so finding one in stored JSON is a reference. */
const learnerItems = `(EXISTS (SELECT 1 FROM learning_boards b WHERE i.kind = 'board' AND b.id = i.canvas_id AND instr(b.items, i.id))
  OR EXISTS (SELECT 1 FROM lecture_boards b WHERE i.kind = 'lecture' AND b.user_id = i.user_id AND b.lecture_id = i.canvas_id
    AND instr(b.items, i.id)))`
/** In a tutor output `o` on its board that meets `where`. */
const tutorOutput = (where: string) => `EXISTS (SELECT 1 FROM tutor_canvas_outputs o
  WHERE o.user_id = i.user_id AND o.kind = i.kind AND o.canvas_id = i.canvas_id AND ${where})`
const keptByTutor = "instr(COALESCE(o.drawing_items, ''), i.id)"
const proposedByTutor = 'instr(o.draft, i.id)'
/** On the board: among the learner's items, or kept tutor items. */
const onBoard = `(${learnerItems} OR ${tutorOutput(keptByTutor)})`

/**
 * Images on one of the learner's boards. A row claims the id before its bytes are written, so an id can never be used to
 * overwrite another learner's image. The limit counts images on the board and those still within their claim window. An
 * image the tutor made is served while the sources of the output it belongs to are still readable, as its drawing is.
 */
export class BoardImages extends AccountRepository {
  private readonly scope: string

  /** `board` is board ?3, which the learner reaches through its learning ?4. */
  constructor(private readonly c: RequestContext, private readonly kind: BoardKind, private readonly board: { id: string; learningId: string }) {
    super(c)
    this.scope = boardKinds[kind].scope(false)
  }

  /** ?1 to ?6: the account, its session, the board, its learning, the image and the board's kind. */
  private async imageArgs(id: string) { return [...await this.args(), this.board.id, this.board.learningId, id, this.kind] as const }

  /**
   * Stores an image for the board: `invalid` when the bytes are not a supported image, `limit` when the board holds its
   * maximum, `missing` when the board is not the learner's to use or the id belongs to another image.
   */
  async store(id: string, bytes: Uint8Array): Promise<'stored' | 'invalid' | 'limit' | 'missing'> {
    const contentType = rasterImageContentType(bytes)
    if (!contentType) return 'invalid'
    const now = Date.now()
    const args = [...await this.imageArgs(id), now, boardImageLimits.perBoard, now - boardImageLimits.claimMs] as const
    // A retried upload of the same image replaces its bytes within its claim window and does not count against the limit.
    const count = `SELECT COUNT(*) FROM board_images i WHERE i.user_id = ?1 AND i.kind = ?6 AND i.canvas_id = ?3 AND i.id != ?5
      AND (i.created_at >= ?9 OR ${onBoard})`
    const claimed = await this.db.prepare(`${this.scope} INSERT INTO board_images (id, user_id, kind, canvas_id, created_at)
      SELECT ?5, ?1, ?6, id, ?7 FROM board_scope WHERE (${count}) < ?8
      ON CONFLICT(id) DO UPDATE SET created_at = excluded.created_at
        WHERE board_images.user_id = excluded.user_id AND board_images.kind = excluded.kind AND board_images.canvas_id = excluded.canvas_id
          AND board_images.created_at >= ?9
      RETURNING id`).bind(...args).first()
    if (claimed) {
      await this.c.env.BOARD_MEDIA.put(id, bytes, { httpMetadata: { contentType } })
      return 'stored'
    }
    const full = await this.db.prepare(`${this.scope} SELECT (${count}) >= ?8 AS full FROM board_scope`)
      .bind(...args).first<number>('full')
    return full ? 'limit' : 'missing'
  }

  /**
   * Serves an image on the learner's canvas: one of their own on the board, or on a lecture board one of the lecture
   * beneath their layer, which its publication shows.
   */
  async serve(id: string) {
    const fromTutor = tutorOutput(`(${keptByTutor} OR ${proposedByTutor}) AND ${boardKinds[this.kind].evidenceAccess}`)
    const lecture = this.kind === 'lecture' ? `UNION ALL SELECT i.object_key FROM lecture_images i JOIN board_scope root ON root.id = i.lecture_id
      WHERE i.id = ?5 AND ${lectureShows('root.publication', 'i.id')}` : ''
    const key = await this.db.prepare(`${this.scope} SELECT i.id AS key FROM board_images i JOIN board_scope root ON root.id = i.canvas_id
      WHERE i.id = ?5 AND i.kind = ?6 AND i.user_id = ?1 AND (i.created_at >= ?7 OR ${learnerItems} OR ${fromTutor}) ${lecture}`)
      .bind(...await this.imageArgs(id), Date.now() - boardImageLimits.claimMs).first<string>('key')
    return key ? serveStoredObject(this.c, this.c.env.BOARD_MEDIA, key) : notFound(this.c)
  }
}

/** The upload route for a board: the image bytes are the request body. */
export async function uploadBoardImage(c: RequestContext, images: BoardImages) {
  const id = idParam(c, 'image')
  const result = await images.store(id, new Uint8Array(await c.req.arrayBuffer()))
  if (result === 'invalid') return badRequest()
  if (result === 'limit') return c.json({ error: 'image_limit' }, 409)
  return result === 'stored' ? c.body(null, 204) : notFound(c)
}

/**
 * Removes the images of learners' boards and of lectures that nothing uses past their claim windows, then the stored bytes
 * no image row claims. Both kinds share BOARD_MEDIA, so an object is left alone until the longer claim window has passed.
 */
export async function removeUnusedBoardImages(env: Bindings) {
  const now = Date.now()
  await env.DB.batch([
    env.DB.prepare(`DELETE FROM board_images AS i WHERE i.created_at < ?1 AND NOT ${onBoard} AND NOT ${tutorOutput(proposedByTutor)}`)
      .bind(now - boardImageLimits.claimMs),
    env.DB.prepare(expiredLectureImages).bind(now - lectureImageLimits.claimMs),
  ])
  await sweepBucket(env.BOARD_MEDIA, keys => keysFound(env.DB,
    `SELECT id AS key FROM board_images WHERE id IN (SELECT value FROM json_each(?1)) UNION ALL ${claimedLectureImages}`, keys),
    Math.max(boardImageLimits.claimMs, lectureImageLimits.claimMs))
}
