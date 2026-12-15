import equal from 'fast-deep-equal'
import { z } from 'zod'
import {
  boardLimits, boardSizes, newId, type BoardBox, type BoardItem, type BoardProposal, type KeptProposal, type MaterialReference,
  type QuotaUse,
} from '@testready/shared'
import { fail, type RequestContext } from '../platform/http'
import { reauthorize } from '../platform/authorization'
import { AccountRepository, idParam, notFound, parsed, revisionField } from '../platform/request'
import { evidenceOnBoard, itemChange, itemRoom, itemShown, itemVisible, itemsTextFull, itemWrites } from './board-items'
import { boardScope, type BoardRef } from './boards'

// The same clearance check chooses a spot, stages the preview and guards the write at Keep.
// It includes readable items outside the model's context budget without returning them to the model.
function pageOccupant(spot: string) {
  const { width, height } = boardSizes.lesson
  const gap = boardLimits.layoutGap
  const x = `json_extract(${spot}, '$.x')`
  const y = `json_extract(${spot}, '$.y')`
  return `SELECT 1 FROM board_scope root JOIN board_items bi ON bi.board_id = root.id WHERE json_extract(bi.item, '$.box.x') < ${x} + ${width + gap}
    AND json_extract(bi.item, '$.box.y') < ${y} + ${height + gap}
    AND json_extract(bi.item, '$.box.x') + json_extract(bi.item, '$.box.width') + ${gap} > ${x}
    AND json_extract(bi.item, '$.box.y') + json_extract(bi.item, '$.box.height') + ${gap} > ${y}
    AND ${itemVisible} LIMIT 1`
}

type Draft = { drawing: BoardProposal; original: BoardItem[] }

/** A turn owns one drawing. Keep makes it read-only and puts a separate editable copy on the board. */
export const turnProposal = (turn: string) => `(SELECT json_object(
  CASE WHEN o.kept_at IS NULL THEN 'proposal' ELSE 'drawing' END, json_extract(o.draft, '$.drawing'))
  FROM tutor_proposals o WHERE o.turn_id = ${turn})`

/** A board item as the tutor works on it: without the evidence a kept tutor item carries, which the Worker alone reads. */
export const tutorView = ({ evidence: _evidence, ...item }: BoardItem): BoardItem => item

/**
 * The tutor's proposals on one of the learner's boards, staged in a chat turn, the one record of each: the turn's reply
 * names it and its page shows it as it is now. One whose turn is never recorded expires. Keeping a proposal puts its items among the board's items, with the proposal's evidence. Statements bind the learner ?1, their
 * session ?2, the board ?3 and its learning ?4 (see `boardScope`).
 */
export class BoardProposals extends AccountRepository {

  constructor(c: RequestContext, private readonly board: BoardRef) {
    super(c)
  }

  private async boardArgs() { return [...await this.args(), this.board.id, this.board.learningId] as const }

  async pageSpot(spots: readonly Pick<BoardBox, 'x' | 'y'>[]) {
    const row = await this.db.prepare(`${boardScope(true)} SELECT spot.key AS idx
      FROM board_scope root, json_each(?5) spot WHERE NOT EXISTS (${pageOccupant('spot.value')}) ORDER BY spot.key LIMIT 1`)
      .bind(...await this.boardArgs(), JSON.stringify(spots)).first<{ idx: number }>()
    return row ? spots[row.idx] : undefined
  }

  /**
   * Stages the tutor's changes on the board the tutor worked on (`original`, as `tutorView` shows it). The images
   * the tutor generated for the drawing take the proposal's evidence with them, in the same batch.
   */
  async stage(proposal: BoardProposal, original: BoardItem[], evidence: MaterialReference[]) {
    const id = newId()
    const { shapes, updates } = proposal
    const draft: Draft = { drawing: proposal,
      original: original.filter(item => updates.some(update => update.id === item.id)) }
    const page = shapes.find(item => item.kind === 'lesson')
    const images = [...updates, ...shapes].flatMap(item => item.kind === 'image' ? [item.media] : [])
    const args = [...await this.boardArgs(), id, Date.now() + boardLimits.proposalTtlMs, JSON.stringify(evidence)] as const
    const [staged] = await this.db.batch([
      this.db.prepare(`${boardScope(true)} INSERT INTO tutor_proposals (id, user_id, board_id, expires_at, evidence, draft)
        SELECT ?5, ?1, root.id, ?6, ?7, ?8 FROM board_scope root
        WHERE ?9 IS NULL OR NOT EXISTS (${pageOccupant('?9')}) RETURNING id`).bind(...args, JSON.stringify(draft), page ? JSON.stringify(page.box) : null),
      // Only a tutor image not yet staged takes evidence: one generated in this turn.
      this.db.prepare(`UPDATE board_images SET evidence = ?7 WHERE changes() = 1 AND user_id = ?1 AND board_id = ?3
        AND origin = 'tutor' AND evidence IS NULL AND id IN (SELECT value FROM json_each(?8))`).bind(...args, JSON.stringify(images)),
    ])
    return (staged.results[0] as { id: string } | undefined)?.id
  }

  /** Apply the whole preview once at the learner's revision, while its sources and edited items still match. */
  async keep(expected: number, proposalId: string): Promise<KeptProposal | 'changed' | { text: QuotaUse }> {
    const scope = boardScope(true)
    const boardArgs = await this.boardArgs()
    const args = [...boardArgs, proposalId] as const
    const usable = `o.id = ?5 AND o.user_id = ?1 AND o.board_id = root.id AND o.kept_at IS NULL AND o.turn_id IS NOT NULL AND o.expires_at IS NULL
      AND ${evidenceOnBoard('o.evidence')}`
    // Read the current version of every item the proposal edits.
    const named = `(SELECT json_group_array(json(${itemShown})) FROM board_items bi WHERE bi.board_id = root.id
      AND bi.id IN (SELECT json_extract(value, '$.id') FROM json_each(o.draft, '$.original')))`
    const row = await this.db.prepare(`${scope} SELECT o.draft, o.evidence, root.revision, ${named} AS named
      FROM tutor_proposals o JOIN board_scope root ON root.id = o.board_id WHERE ${usable}`)
      .bind(...args).first<{ draft: string; evidence: string; revision: number; named: string }>()
    if (!row || row.revision !== expected) return 'changed'
    const draft = JSON.parse(row.draft) as Draft
    const evidence = JSON.parse(row.evidence) as MaterialReference[]
    const board = new Map((JSON.parse(row.named) as BoardItem[]).map(item => [item.id, item]))
    const { shapes, updates } = draft.drawing
    const unchanged = (item: BoardItem) => {
      const current = board.get(item.id)
      return !!current && equal(tutorView(current), item)
    }
    if (draft.original.length !== updates.length || !draft.original.every(unchanged)) return 'changed'
    const page = shapes.find(item => item.kind === 'lesson')
    const kept = [...updates, ...shapes]
    const token = newId()
    const changes = { put: kept, remove: [] }
    const { ids, bytes } = itemChange(changes)
    // Retire an obstructed page before the ordinary proposal write in this same batch. Separating
    // clearance from the quota predicate keeps both statements within D1's expression depth.
    const retireBlocked = page ? [
      this.db.prepare(`${scope} DELETE FROM tutor_proposals WHERE id = ?5 AND user_id = ?1 AND board_id = ?3 AND kept_at IS NULL
        AND EXISTS (SELECT 1 FROM board_scope WHERE revision = ?6) AND EXISTS (${pageOccupant('?7')})`)
        .bind(...boardArgs, proposalId, expected, JSON.stringify(page.box)),
    ] : []
    const results = await this.db.batch([
      ...retireBlocked,
      this.db.prepare(`${scope} UPDATE learning_boards SET revision = revision + 1, write_token = ?7
        WHERE id = ?3 AND revision = ?6 AND EXISTS (SELECT 1 FROM tutor_proposals o JOIN board_scope root ON root.id = o.board_id
          WHERE ${usable}) AND ${itemRoom('?1', '?3', '?8', '?9')} RETURNING revision`)
        .bind(...args, expected, token, ids, bytes),
      ...itemWrites(this.db, this.board.id, token, changes, evidence),
      this.db.prepare(`UPDATE tutor_proposals SET kept_at = ?4, draft = json_remove(draft, '$.original')
        WHERE id = ?1 AND EXISTS (SELECT 1 FROM learning_boards WHERE id = ?2 AND write_token = ?3)`).bind(proposalId, this.board.id, token, Date.now()),
    ])
    if (page && results[0]!.meta.changes) return 'changed'
    const saved = results[retireBlocked.length]!.results[0] as { revision: number } | undefined
    if (saved) return { revision: saved.revision, kept: kept.map(item => evidence.length ? { ...item, evidence } : item) }
    const full = await itemsTextFull(this.db, this.actor, this.board.id, changes)
    return full ? { text: full } : 'changed'
  }

  /** Discards a proposed drawing the learner did not keep. */
  async discard(proposalId: string) {
    const discarded = await this.db.prepare(`${boardScope(false)} DELETE FROM tutor_proposals
      WHERE id = ?5 AND user_id = ?1 AND kept_at IS NULL AND board_id IN (SELECT id FROM board_scope)`)
      .bind(...await this.boardArgs(), proposalId).run()
    return discarded.meta.changes === 1
  }
}

const keepBody = z.strictObject({ revision: revisionField })

export async function keepProposal(c: RequestContext, board: BoardRef) {
  const proposal = idParam(c, 'proposal')
  const { revision } = await parsed(c, keepBody)
  const kept = await new BoardProposals(c, board).keep(revision, proposal)
  if (kept === 'changed') {
    // Keeping a proposal needs the tutor grant, which the write rechecks in SQL; the refusal names what was missing.
    const access = await reauthorize(c, 'ai.learning_explain')
    return access.response ?? fail(c, 'board_changed', 409)
  }
  return 'text' in kept ? fail(c, 'text_storage_limit', 409, kept.text) : c.json(kept)
}

/** `DELETE …/proposals/:proposal`: discards the entire proposal. */
export async function discardProposal(c: RequestContext, board: BoardRef) {
  if (await new BoardProposals(c, board).discard(idParam(c, 'proposal'))) return c.body(null, 204)
  return (await reauthorize(c, 'learning.read')).response ?? notFound(c)
}

/** Removes tutor proposals that expired before their chat turn was recorded. */
export function removeExpiredProposals(db: D1Database) {
  return db.prepare('DELETE FROM tutor_proposals WHERE expires_at <= ?').bind(Date.now()).run()
}
