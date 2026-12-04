import { getCookie } from 'hono/cookie'
import { canvasLimits, canvasSizes, newId, type CanvasItem, type CanvasProposal, type LearningCanvas, type TutorCanvasAction, type TutorCanvasChange, type TutorCanvasItem, type TutorReply } from '@testready/shared'
import { learningAccess, liveAccount, collectionAccess } from '../platform/access-sql'
import { digest } from '../platform/digest'
import { badRequest, integer, payload, textField, uuid, type RequestContext } from '../platform/http'
import { reauthorize } from '../platform/authorization'
import { readCanvasItems } from '../tutor/canvas'
import { SESSION_COOKIE } from '../platform/identity'
import { lessonSpace, visibleLearningSpace, visibleLearningSpaces, visibleLessonSpace } from '../platform/learning-visibility'
import { ownedLearningSpace, personalTopicReferences } from './personal-scope'
import type { MaterialVersion } from '../tutor/materials'

type Kind = 'lesson' | 'personal'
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

export class CanvasTutorRepository {
  private readonly actor: string
  private readonly session: Promise<string>
  private readonly db: D1Database

  constructor(c: RequestContext, private readonly kind: Kind, private readonly id: string) {
    this.actor = c.get('actor').id
    this.session = digest(getCookie(c, SESSION_COOKIE)!)
    this.db = c.env.DB
  }

  private async args() { return [this.actor, await this.session, this.id] as const }

  private scope(inference = false) {
    if (this.kind === 'personal') {
      const tutor = inference ? 'ai.personal_explain' : 'personal.use'
      return `${visibleLearningSpaces}, board_scope AS (
        SELECT b.id, p.id AS space_id FROM personal_learning_canvases b
        JOIN personal_learning_spaces p ON p.id = b.space_id WHERE b.id = ?3 AND ${ownedLearningSpace()}
          AND ${liveAccount('?1', learningAccess(tutor), '?2')}
      )`
    }
    const tutor = inference ? 'ai.lesson_explain' : 'learning.read'
    return `${visibleLearningSpace(lessonSpace('?3'))}, board_scope AS (
      SELECT l.id, l.publication, l.published_revision, g.published_revision AS guide_revision
      FROM learning_lessons l JOIN collections c ON c.id = l.collection_id
      LEFT JOIN learning_guides g ON g.collection_id = c.id
      WHERE l.id = ?3 AND l.published_revision IS NOT NULL AND ${visibleLessonSpace} AND c.archived_at IS NULL
        AND ${collectionAccess('?1')} AND ${liveAccount('?1', learningAccess(tutor), '?2')}
    )`
  }

  private evidenceAccess() {
    const version = (field: string) => `json_extract(dep.value, '$.${field}')`
    if (this.kind === 'personal') return `NOT EXISTS (
      SELECT 1 FROM json_each(o.evidence) dep WHERE CASE WHEN ${version('personal')} IS NOT NULL THEN NOT EXISTS (
        SELECT 1 FROM personal_learning_sources s WHERE s.space_id = root.space_id AND s.id = ${version('id')} AND s.version = ${version('personal')}
      ) ELSE NOT EXISTS (SELECT 1 FROM (${personalTopicReferences('root.space_id')}) ref
        WHERE ref.materialId = ${version('id')} AND ref.revision = ${version('revision')} AND ref.sectionId = ${version('sectionId')})
      END)`
    return `o.lesson_revision = root.published_revision AND o.guide_revision IS root.guide_revision AND NOT EXISTS (
      SELECT 1 FROM json_each(o.evidence) dep WHERE NOT EXISTS (
        SELECT 1 FROM json_each(root.publication, '$.references') ref JOIN study_materials m
          ON m.id = ${version('id')} AND m.published_revision = ${version('revision')}
        JOIN collections source ON source.id = m.collection_id
        WHERE json_extract(ref.value, '$.materialId') = m.id AND json_extract(ref.value, '$.revision') = m.published_revision
          AND json_extract(ref.value, '$.sectionId') = ${version('sectionId')}
          AND source.archived_at IS NULL AND ${collectionAccess('?1', 'source')}
      ))`
  }

  private readonly onBoard = 'o.user_id = ?1 AND o.canvas_id = ?3 AND o.canvas_id = root.id'

  async stage(reply: TutorReply, original: CanvasItem[], evidence: MaterialVersion[], lesson?: { revision: number; guideRevision: number | null }) {
    if (!reply.canvas) return
    const id = newId()
    const { note = '', shapes, updates } = reply.canvas
    const draft: Draft = { note, drawing: shapes.length || updates.length ? { shapes, updates } : undefined,
      original: original.filter(item => updates.some(update => update.id === item.id)) }
    const row = await this.db.prepare(`${this.scope(true)} INSERT INTO tutor_canvas_outputs
      (id, user_id, kind, canvas_id, lesson_revision, guide_revision, expires_at, evidence, draft)
      SELECT ?4, ?1, ?5, id, ?6, ?7, ?8, ?9, ?10 FROM board_scope RETURNING id`)
      .bind(...await this.args(), id, this.kind, lesson?.revision ?? null, lesson?.guideRevision ?? null,
        Date.now() + canvasLimits.proposalTtlMs, JSON.stringify(evidence), JSON.stringify(draft)).first<{ id: string }>()
    return row?.id
  }

  private async visible() {
    const { results } = await this.db.prepare(`${this.scope()} SELECT o.id, o.evidence, o.note_items AS note, o.drawing_items AS drawing,
      o.note_revision AS noteRevision, o.drawing_revision AS drawingRevision
      FROM tutor_canvas_outputs o JOIN board_scope root ON root.id = o.canvas_id
      WHERE ${this.onBoard} AND o.kind = ?4 AND (o.note_items IS NOT NULL OR o.drawing_items IS NOT NULL) AND ${this.evidenceAccess()}`)
      .bind(...await this.args(), this.kind).all<OutputRow>()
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

  async workingBoard(canvas: LearningCanvas | null) {
    const visible = await this.visible()
    const items = new Map(canvas?.items.map(item => [item.id, item]))
    for (const [id, { item }] of visible) items.set(id, item)
    return { items: [...items.values()], evidence: [...visible.values()].flatMap(entry => entry.evidence) }
  }

  async selection(canvas: LearningCanvas | null, ids: string[]) {
    const visible = ids.length ? await this.visible() : new Map<string, TutorCanvasItem & { evidence: MaterialVersion[] }>()
    const authored = new Map(canvas?.items.map(item => [item.id, item]))
    return {
      items: ids.flatMap(id => {
        const item = visible.get(id)?.item ?? authored.get(id)
        return item ? [item] : []
      }),
      evidence: ids.flatMap(id => visible.get(id)?.evidence ?? []),
    }
  }

  async change(canvas: LearningCanvas, expected: number | null, outputId: string, action: TutorCanvasAction, change: TutorCanvasChange) {
    if (canvas.revision !== expected) return false
    const position = change && 'x' in change ? change : null
    const keep = !!change && ('keep' in change || 'x' in change)
    const edited = change && 'item' in change ? change.item : null
    const [field, revisionField] = actionFields[action]
    const values = [...await this.args(), outputId, this.kind, Date.now()] as const
    const scope = this.scope(keep)
    if (!change && action === 'drawing') {
      const [discarded] = await this.db.batch([
        this.db.prepare(`${scope} UPDATE tutor_canvas_outputs AS o SET draft = json_remove(draft, '$.drawing')
          WHERE o.id = ?4 AND o.kind = ?5 AND o.drawing_items IS NULL AND json_type(o.draft, '$.drawing') IS NOT NULL
            AND EXISTS (SELECT 1 FROM board_scope root WHERE ${this.onBoard})`).bind(...values.slice(0, -1)),
        this.db.prepare(`UPDATE learning_session_turns
          SET reply = json_set(reply, '$.canvas.shapes', json('[]'), '$.canvas.updates', json('[]')), objects = '[]'
          WHERE changes() = 1 AND json_extract(reply, '$.canvasOutputId') = ?
            AND session_id IN (SELECT id FROM learning_sessions WHERE user_id = ?)`).bind(outputId, this.actor),
      ])
      if (discarded.meta.changes) return true
    }
    const stagedField = action === 'note' ? 'note' : 'drawing'
    const canUse = `${this.onBoard} AND o.id = ?4 AND o.kind = ?5 AND ${keep
      ? `(o.expires_at IS NULL OR o.expires_at > ?6 OR o.${field} IS NOT NULL) AND ${this.evidenceAccess()}
        AND json_type(o.draft, '$.${stagedField}') IS NOT NULL`
      : `o.${field} IS NOT NULL AND ?6 IS NOT NULL${edited ? ` AND ${this.evidenceAccess()}` : ''}`}`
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
      const selected = draft.original.filter(item => updates.some(update => update.id === item.id))
      const current = await this.selection(canvas, selected.map(item => item.id))
      if (selected.length !== updates.length || JSON.stringify(selected) !== JSON.stringify(current.items)) return false
      items = [...updates, ...shapes]
    }
    if (keep && !items?.length) return false
    const serialized = items ? JSON.stringify(items) : null
    if (serialized && new TextEncoder().encode(serialized).length > canvasLimits.bytes) return false
    const token = newId()
    const authorization = `EXISTS (SELECT 1 FROM tutor_canvas_outputs o JOIN board_scope root ON root.id = o.canvas_id WHERE ${canUse}
      AND (${keep ? `o.${field} IS NULL AND (SELECT COALESCE(SUM(COALESCE(json_array_length(other.note_items), 0)
        + COALESCE(json_array_length(other.drawing_items), 0)), 0) FROM tutor_canvas_outputs other
        WHERE other.user_id = ?1 AND other.kind = ?5 AND other.canvas_id = ?3) + ?10 <= ${canvasLimits.items}` : '?10 = 0'}))`
    const write = this.kind === 'personal'
      ? this.db.prepare(`${scope} UPDATE personal_learning_canvases SET revision = revision + 1, write_token = ?8
        WHERE id = ?3 AND revision = ?7 AND ?9 IS NOT NULL AND ${authorization}`)
      : this.db.prepare(`${scope} INSERT INTO learning_canvases (user_id, lesson_id, revision, items, write_token)
        SELECT ?1, ?3, 0, ?9, ?8 WHERE ${authorization}
          AND (?7 IS NULL OR EXISTS (SELECT 1 FROM learning_canvases current WHERE current.user_id = ?1 AND current.lesson_id = ?3 AND current.revision = ?7))
        ON CONFLICT(user_id, lesson_id) DO UPDATE SET revision = learning_canvases.revision + 1, write_token = excluded.write_token
          WHERE learning_canvases.revision = ?7`)
    const table = this.kind === 'personal' ? 'personal_learning_canvases WHERE id = ?' : 'learning_canvases WHERE lesson_id = ? AND user_id = ?'
    const revisions = this.kind === 'personal' ? [this.id, token] : [this.id, this.actor, token]
    const [updated] = await this.db.batch([
      write.bind(...values, expected, token, JSON.stringify(canvas.items), keep ? items?.length ?? 0 : 0),
      this.db.prepare(`UPDATE tutor_canvas_outputs SET ${field} = ?, ${revisionField} = ${edited ? revisionField : '?'},
        expires_at = CASE WHEN kind = 'lesson' AND expires_at IS NOT NULL THEN ? ELSE expires_at END
        WHERE id = ? AND EXISTS (SELECT 1 FROM ${table} AND write_token = ?)`)
        .bind(serialized, ...(edited ? [] : [serialized ? (expected ?? -1) + 1 : null]), Date.now() + canvasLimits.proposalTtlMs, outputId, ...revisions),
    ])
    return updated.meta.changes === 1
  }
}

export async function changeCanvasTutorOutput(c: RequestContext, kind: Kind, id: string, read: () => Promise<LearningCanvas | null>) {
  const output = textField(c.req.param('output'), uuid)
  const action = textField(c.req.param('action'), /^(note|drawing)$/) as TutorCanvasAction
  const body = await payload(c)
  const expected = body.revision === null ? null : integer(body.revision, 0)
  const apply = c.req.method === 'PUT'
  if (apply && action === 'drawing' && (body.x !== undefined || body.y !== undefined)) return badRequest()
  const tutor = kind === 'lesson' ? 'ai.lesson_explain' : 'ai.personal_explain'
  if (apply) {
    const access = await reauthorize(c, tutor)
    if (access.response) return access.response
  }
  const position = apply && action === 'note' ? { x: Number(body.x), y: Number(body.y) } : null
  if (position && (typeof body.x !== 'number' || typeof body.y !== 'number' ||
      ![position.x, position.y].every(value => Number.isFinite(value) && Math.abs(value) <= canvasLimits.coordinate))) return badRequest()
  const canvas = await read()
  if (!canvas) return c.json({ error: 'not_found' }, 404)
  const managed = new CanvasTutorRepository(c, kind, id)
  const change: TutorCanvasChange = c.req.method === 'PATCH' ? { item: readCanvasItems([body.item])[0]! }
    : apply ? position ?? { keep: true } : null
  if (!await managed.change(canvas, expected, output, action, change)) {
    const access = await reauthorize(c, apply ? tutor : kind === 'lesson' ? 'learning.read' : 'personal.use')
    if (access.response) return access.response
    return c.json({ error: 'canvas_changed' }, 409)
  }
  const updated = await read()
  return updated ? c.json({ canvas: await managed.project(updated) }) : c.json({ error: 'not_found' }, 404)
}
