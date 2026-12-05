import { z } from 'zod'
import { canvasLimits, canvasSizes, newId, type CanvasItem, type CanvasProposal, type LearningCanvas, type TutorCanvasAction, type TutorCanvasChange, type TutorCanvasItem, type TutorReply } from '@testready/shared'
import type { RequestContext } from '../platform/http'
import { reauthorize } from '../platform/authorization'
import { canvasItemsInput } from '../tutor/canvas'
import type { MaterialVersion } from '../tutor/materials'
import { AccountRepository, idParam, idsField, notFound, parsed, parseValue, revisionField } from '../platform/request'
import { boardKinds, type BoardRef } from './board-kinds'

type Draft = { note: string; drawing?: Pick<CanvasProposal, 'shapes' | 'updates'>; original: CanvasItem[] }
type OutputRow = {
  id: string
  evidence: string
  note: string | null
  drawing: string | null
  noteRevision: number | null
  drawingRevision: number | null
}

const actionFields = {
  note: ['note_items', 'note_revision'],
  drawing: ['drawing_items', 'drawing_revision'],
} as const

/**
 * The tutor's output on one of the learner's boards: what it staged in a chat turn, and the notes and drawings the learner
 * kept. Statements bind the learner ?1, their session ?2, the board ?3 and its learning ?4 (see `boardKinds`' `scope`).
 */
export class CanvasTutorRepository extends AccountRepository {
  private readonly rules: (typeof boardKinds)[BoardRef['kind']]

  constructor(c: RequestContext, private readonly board: BoardRef) {
    super(c)
    this.rules = boardKinds[board.kind]
  }

  private async boardArgs() { return [...await this.args(), this.board.id, this.board.learningId] as const }

  private readonly onBoard = 'o.user_id = ?1 AND o.canvas_id = ?3 AND o.canvas_id = root.id'

  async stage(reply: TutorReply, original: CanvasItem[], evidence: MaterialVersion[], lecture?: { revision: number; guideRevision: number | null }) {
    if (!reply.canvas) return
    const id = newId()
    const { note = '', shapes, updates } = reply.canvas
    const draft: Draft = { note, drawing: shapes.length || updates.length ? { shapes, updates } : undefined,
      original: original.filter(item => updates.some(update => update.id === item.id)) }
    const row = await this.db.prepare(`${this.rules.scope(true)} INSERT INTO tutor_canvas_outputs
      (id, user_id, kind, canvas_id, lecture_revision, guide_revision, expires_at, evidence, draft)
      SELECT ?5, ?1, ?6, id, ?7, ?8, ?9, ?10, ?11 FROM board_scope RETURNING id`)
      .bind(...await this.boardArgs(), id, this.board.kind, lecture?.revision ?? null, lecture?.guideRevision ?? null,
        Date.now() + canvasLimits.proposalTtlMs, JSON.stringify(evidence), JSON.stringify(draft)).first<{ id: string }>()
    return row?.id
  }

  private async visible() {
    const { results } = await this.db.prepare(`${this.rules.scope(false)} SELECT o.id, o.evidence, o.note_items AS note, o.drawing_items AS drawing,
      o.note_revision AS noteRevision, o.drawing_revision AS drawingRevision
      FROM tutor_canvas_outputs o JOIN board_scope root ON root.id = o.canvas_id
      WHERE ${this.onBoard} AND o.kind = ?5 AND (o.note_items IS NOT NULL OR o.drawing_items IS NOT NULL) AND ${this.rules.evidenceAccess}`)
      .bind(...await this.boardArgs(), this.board.kind).all<OutputRow>()
    const saved = results.flatMap(row => (['note', 'drawing'] as const).flatMap(action => row[action] ? [{
      outputId: row.id, action, items: JSON.parse(row[action]!) as CanvasItem[],
      evidence: JSON.parse(row.evidence) as MaterialVersion[], revision: row[action === 'note' ? 'noteRevision' : 'drawingRevision']!,
    }] : [])).sort((a, b) => a.revision - b.revision)
    const visible = new Map<string, TutorCanvasItem & { evidence: MaterialVersion[] }>()
    for (const { outputId, action, evidence, items } of saved) {
      for (const item of items) visible.set(item.id, { outputId, action, item, evidence })
    }
    return visible
  }

  async project(canvas: LearningCanvas): Promise<LearningCanvas> {
    const saved = [...(await this.visible()).values()].map(({ outputId, action, item }) => ({ outputId, action, item }))
    return saved.length ? { ...canvas, tutorItems: saved } : canvas
  }

  /** The board the tutor works on: the lecture canvas beneath, the learner's items, and kept tutor items over both. */
  async workingBoard(canvas: LearningCanvas) {
    const visible = await this.visible()
    const items = new Map([...canvas.base ?? [], ...canvas.items].map(item => [item.id, item]))
    for (const [id, { item }] of visible) items.set(id, item)
    return { items: [...items.values()], evidence: [...visible.values()].flatMap(entry => entry.evidence) }
  }

  /**
   * Empties a proposed drawing in the chat turn that proposed it once the drawing is kept or discarded, so a reopened chat
   * no longer offers it. Runs after the batch statement that retired the proposal, and only when that changed a row.
   */
  private retiredInTurn(outputId: string) {
    return this.db.prepare(`UPDATE learning_session_turns
      SET reply = json_set(reply, '$.canvas.shapes', json('[]'), '$.canvas.updates', json('[]')), objects = '[]'
      WHERE changes() = 1 AND json_extract(reply, '$.canvasOutputId') = ?
        AND session_id IN (SELECT id FROM learning_sessions WHERE user_id = ?)`).bind(outputId, this.actor)
  }

  /** Discards a proposed drawing that was never kept. */
  private async discard(outputId: string) {
    const [discarded] = await this.db.batch([
      this.db.prepare(`${this.rules.scope(false)} UPDATE tutor_canvas_outputs AS o SET draft = json_remove(draft, '$.drawing')
        WHERE o.id = ?5 AND o.kind = ?6 AND o.drawing_items IS NULL AND json_type(o.draft, '$.drawing') IS NOT NULL
          AND EXISTS (SELECT 1 FROM board_scope root WHERE ${this.onBoard})`).bind(...await this.boardArgs(), outputId, this.board.kind),
      this.retiredInTurn(outputId),
    ])
    return discarded.meta.changes === 1
  }

  /**
   * The board write every change makes: it moves the board from revision ?8 to the next and marks it with token ?9 when
   * `authorization` holds, creating a lecture layer with items ?10 that the learner has not saved yet. Statements that
   * follow in the batch apply only to the write carrying their token. ?5 to ?7 and ?11 are the change's own parameters.
   */
  private boardWrite(scope: string, authorization: string) {
    return this.board.kind === 'board'
      ? this.db.prepare(`${scope} UPDATE learning_boards SET revision = revision + 1, write_token = ?9
        WHERE id = ?3 AND learning_id = ?4 AND revision = ?8 AND ?10 IS NOT NULL AND ${authorization}`)
      : this.db.prepare(`${scope} INSERT INTO lecture_boards (user_id, lecture_id, revision, items, write_token)
        SELECT ?1, ?3, 0, ?10, ?9 WHERE ${authorization}
          AND (?8 IS NULL OR EXISTS (SELECT 1 FROM lecture_boards current WHERE current.user_id = ?1 AND current.lecture_id = ?3 AND current.revision = ?8))
        ON CONFLICT(user_id, lecture_id) DO UPDATE SET revision = lecture_boards.revision + 1, write_token = excluded.write_token
          WHERE lecture_boards.revision = ?8`)
  }

  /** The condition, and its parameters, that a statement applies only after the board write carrying `token`. */
  private written(token: string) {
    return this.board.kind === 'board'
      ? { sql: 'EXISTS (SELECT 1 FROM learning_boards WHERE id = ? AND write_token = ?)', params: [this.board.id, token] }
      : { sql: 'EXISTS (SELECT 1 FROM lecture_boards WHERE lecture_id = ? AND user_id = ? AND write_token = ?)', params: [this.board.id, this.actor, token] }
  }

  /**
   * Removes kept tutor items from every output on the board that holds them, in one revision-guarded write. The tutor can
   * keep its own version of an item in several outputs; the learner removes the item, not one version of it.
   */
  async removeItems(canvas: LearningCanvas, expected: number | null, ids: string[]) {
    if (canvas.revision !== expected) return false
    const { results } = await this.db.prepare(`${this.rules.scope(false)} SELECT o.id, o.note_items AS note, o.drawing_items AS drawing
      FROM tutor_canvas_outputs o JOIN board_scope root ON root.id = o.canvas_id
      WHERE ${this.onBoard} AND o.kind = ?5 AND (o.note_items IS NOT NULL OR o.drawing_items IS NOT NULL)`)
      .bind(...await this.boardArgs(), this.board.kind).all<Pick<OutputRow, 'id' | 'note' | 'drawing'>>()
    const found = new Set<string>()
    const changes = results.flatMap(row => (['note', 'drawing'] as const).flatMap(action => {
      const items = JSON.parse(row[action] ?? '[]') as CanvasItem[]
      const rest = items.filter(item => !ids.includes(item.id))
      if (rest.length === items.length) return []
      for (const item of items) if (ids.includes(item.id)) found.add(item.id)
      return [{ id: row.id, action, items: rest.length ? JSON.stringify(rest) : null }]
    }))
    if (found.size !== ids.length) return false
    const token = newId()
    const written = this.written(token)
    const [updated] = await this.db.batch([
      this.boardWrite(this.rules.scope(false), 'EXISTS (SELECT 1 FROM board_scope) AND ?11 = 0')
        .bind(...await this.boardArgs(), null, this.board.kind, Date.now(), expected, token, JSON.stringify(canvas.items), 0),
      ...changes.map(({ id, action, items }) => {
        const [field, revisionField] = actionFields[action]
        return this.db.prepare(`UPDATE tutor_canvas_outputs SET ${field} = ?, ${revisionField} = CASE WHEN ? IS NULL THEN NULL ELSE ${revisionField} END
          WHERE id = ? AND ${written.sql}`).bind(items, items, id, ...written.params)
      }),
    ])
    return updated.meta.changes === 1
  }

  async change(canvas: LearningCanvas, expected: number | null, outputId: string, action: TutorCanvasAction, change: TutorCanvasChange) {
    if (canvas.revision !== expected) return false
    // Null discards a proposed drawing that was never kept; kept items are removed with `removeItems`.
    if (!change) return action === 'drawing' && await this.discard(outputId)
    const position = 'x' in change ? change : null
    const keep = 'keep' in change || 'x' in change
    const edited = 'item' in change ? change.item : null
    const [field, revisionField] = actionFields[action]
    const values = [...await this.boardArgs(), outputId, this.board.kind, Date.now()] as const
    const scope = this.rules.scope(keep)
    const stagedField = action === 'note' ? 'note' : 'drawing'
    const canUse = `${this.onBoard} AND o.id = ?5 AND o.kind = ?6 AND ${keep
      ? `(o.expires_at IS NULL OR o.expires_at > ?7 OR o.${field} IS NOT NULL) AND ${this.rules.evidenceAccess}
        AND json_type(o.draft, '$.${stagedField}') IS NOT NULL`
      : `o.${field} IS NOT NULL AND ?7 IS NOT NULL${edited ? ` AND ${this.rules.evidenceAccess}` : ''}`}`
    const row = await this.db.prepare(`${scope} SELECT o.draft, o.${field} AS stored FROM tutor_canvas_outputs o
      JOIN board_scope root ON root.id = o.canvas_id WHERE ${canUse}`)
      .bind(...values).first<{ draft: string; stored: string | null }>()
    if (!row) return false
    if (keep && row.stored) return true

    const draft = JSON.parse(row.draft) as Draft
    let items: CanvasItem[] | null = null
    if (edited && row.stored) {
      const saved = JSON.parse(row.stored) as CanvasItem[]
      if (!saved.some(item => item.id === edited.id)) return false
      items = saved.map(item => item.id === edited.id ? edited : item)
    }
    if (position && action === 'note' && draft.note) {
      items = [{ id: outputId, kind: 'note', ...position, ...canvasSizes.note, color: 'amber', text: draft.note }]
    }
    if (keep && action === 'drawing' && draft.drawing) {
      const { shapes, updates } = draft.drawing
      // The items the drawing edits must still be on the board as the tutor saw them.
      const selected = draft.original.filter(item => updates.some(update => update.id === item.id))
      const board = new Map((await this.workingBoard(canvas)).items.map(item => [item.id, item]))
      if (selected.length !== updates.length || selected.some(item => JSON.stringify(item) !== JSON.stringify(board.get(item.id)))) return false
      items = [...updates, ...shapes]
    }
    if (keep && !items?.length) return false
    const serialized = items ? JSON.stringify(items) : null
    if (serialized && new TextEncoder().encode(serialized).length > canvasLimits.bytes) return false
    const token = newId()
    const authorization = `EXISTS (SELECT 1 FROM tutor_canvas_outputs o JOIN board_scope root ON root.id = o.canvas_id WHERE ${canUse}
      AND (${keep ? `o.${field} IS NULL AND (SELECT COALESCE(SUM(COALESCE(json_array_length(other.note_items), 0)
        + COALESCE(json_array_length(other.drawing_items), 0)), 0) FROM tutor_canvas_outputs other
        WHERE other.user_id = ?1 AND other.kind = ?6 AND other.canvas_id = ?3) + ?11 <= ${canvasLimits.items}` : '?11 = 0'}))`
    const written = this.written(token)
    // A kept drawing is no longer a proposal: retiring it means a reopened chat cannot offer it again.
    const retired = keep && action === 'drawing' ? [
      this.db.prepare(`UPDATE tutor_canvas_outputs SET draft = json_remove(draft, '$.drawing') WHERE id = ? AND changes() = 1`).bind(outputId),
      this.retiredInTurn(outputId),
    ] : []
    const [updated] = await this.db.batch([
      this.boardWrite(scope, authorization).bind(...values, expected, token, JSON.stringify(canvas.items), keep ? items?.length ?? 0 : 0),
      this.db.prepare(`UPDATE tutor_canvas_outputs SET ${field} = ?, ${revisionField} = ${edited ? revisionField : '?'},
        expires_at = CASE WHEN kind = 'lecture' AND expires_at IS NOT NULL THEN ? ELSE expires_at END
        WHERE id = ? AND ${written.sql}`)
        .bind(serialized, ...(edited ? [] : [serialized ? (expected ?? -1) + 1 : null]), Date.now() + canvasLimits.proposalTtlMs, outputId, ...written.params),
      ...retired,
    ])
    return updated.meta.changes === 1
  }
}

const revision = revisionField.nullable()
const coordinate = z.number().min(-canvasLimits.coordinate).max(canvasLimits.coordinate)
/**
 * The body of each change to a tutor output, at the board revision the learner read: keeping a note where the learner
 * places it (`PUT …/note`), keeping a drawing (`PUT …/drawing`), editing a kept item (`PATCH`), and discarding a proposed
 * drawing (`DELETE`).
 */
const changeBodies = {
  keepNote: z.strictObject({ revision, x: coordinate, y: coordinate }),
  keepDrawing: z.strictObject({ revision }),
  edit: z.strictObject({ revision, item: canvasItemsInput.learnerItem }),
  discard: z.strictObject({ revision }),
}
const removeBody = z.strictObject({ revision, remove: idsField(canvasLimits.selected).min(1) })
const outputActions = z.enum(['note', 'drawing'])

/** `PUT|PATCH|DELETE …/canvas/tutor/:output/:action`: keeps, edits or discards one tutor output on the board. */
export async function changeCanvasTutorOutput(c: RequestContext, board: BoardRef) {
  const output = idParam(c, 'output')
  const action = parseValue(outputActions, c.req.param('action'))
  const method = c.req.method
  let expected: number | null
  let change: TutorCanvasChange
  if (method === 'PUT' && action === 'note') {
    const body = await parsed(c, changeBodies.keepNote)
    expected = body.revision
    change = { x: body.x, y: body.y }
  } else if (method === 'PUT') {
    expected = (await parsed(c, changeBodies.keepDrawing)).revision
    change = { keep: true }
  } else if (method === 'PATCH') {
    const body = await parsed(c, changeBodies.edit)
    expected = body.revision
    change = { item: body.item }
  } else {
    expected = (await parsed(c, changeBodies.discard)).revision
    change = null
  }
  const rules = boardKinds[board.kind]
  const canvas = await rules.read(c, board)
  if (!canvas) return notFound(c)
  const managed = new CanvasTutorRepository(c, board)
  const changed = await managed.change(canvas, expected, output, action, change)
  // Keeping tutor output needs the tutor grant, which the change rechecks in SQL; the refusal names what was missing.
  return changedBoard(c, managed, board, changed, method === 'PUT' ? 'ai.learning_explain' : rules.operation)
}

/** `DELETE …/canvas/tutor`: removes the selected kept tutor items from the board, whichever outputs hold them. */
export async function removeCanvasTutorItems(c: RequestContext, board: BoardRef) {
  const { revision: expected, remove } = await parsed(c, removeBody)
  const rules = boardKinds[board.kind]
  const canvas = await rules.read(c, board)
  if (!canvas) return notFound(c)
  const managed = new CanvasTutorRepository(c, board)
  return changedBoard(c, managed, board, await managed.removeItems(canvas, expected, remove), rules.operation)
}

/** The board after a tutor output change: the changed board, or why the change was refused. */
async function changedBoard(c: RequestContext, managed: CanvasTutorRepository, board: BoardRef, changed: boolean,
  operation: Parameters<typeof reauthorize>[1]) {
  if (!changed) {
    const access = await reauthorize(c, operation)
    if (access.response) return access.response
    return c.json({ error: 'canvas_changed' }, 409)
  }
  const updated = await boardKinds[board.kind].read(c, board)
  return updated ? c.json({ canvas: await managed.project(updated) }) : notFound(c)
}

/** Removes staged tutor output whose proposal expired before the learner kept a note or a drawing from it. */
export function removeExpiredCanvasOutputs(db: D1Database, now = Date.now()) {
  return db.prepare('DELETE FROM tutor_canvas_outputs WHERE expires_at <= ? AND note_items IS NULL AND drawing_items IS NULL')
    .bind(now).run()
}
