import { z } from 'zod'
import type { CanvasItem, LearningCanvas } from '@testready/shared'
import { learningAccess } from '../platform/access-sql'
import type { RequestContext } from '../platform/http'
import { revisionField } from '../platform/request'
import { canvasItemsInput } from '../tutor/canvas'
import { LearningBoardRepository, ownBoard } from './boards'
import { evidenceReadable, LearningRepository, lectureRead } from './repository'

/** A learner's layer over a published lecture, or one of their own boards in a learning. */
export type BoardKind = 'lecture' | 'board'

/** A learner's board, reached through its learning: lecture or board `id` of learning `learningId`. */
export interface BoardRef {
  kind: BoardKind
  learningId: string
  id: string
}

/** Everything that differs between the kinds of board a learner works on, so every board route and the tutor share one rule. */
interface BoardKindRules {
  /** The operation that lets a learner use the board; the tutor needs `ai.learning_explain` on either. */
  operation: 'learning.read' | 'learning.boards'
  /** `PUT …/canvas`: the learner's items at the revision they read; a lecture layer is made by its first save (`revision` null). */
  canvasBody: z.ZodType<{ revision: number | null; items: CanvasItem[] }>
  /**
   * Defines `board_scope`: board ?3 of learning ?4 when the learner ?1, signed in with session ?2, may use it, or may ask
   * the tutor about it when `inference` is set. A lecture board is the learner's own layer over that published lecture.
   */
  scope: (inference: boolean) => string
  /**
   * Whether tutor output `o` on board `root` still rests only on sources the learner ?1 can read: the learner's own
   * materials in the learning, or sections the lecture (on a lecture board) or the learning (on the learner's board)
   * cites. A lecture output also needs the lecture and its guide unchanged since it was made.
   */
  evidenceAccess: string
  read: (c: RequestContext, board: BoardRef) => Promise<LearningCanvas | null>
  save: (c: RequestContext, board: BoardRef, items: CanvasItem[], revision: number | null) => Promise<LearningCanvas | null>
}

const lectureEvidence = evidenceReadable('o.evidence', 'root.publication', 'root.learning_id')

export const boardKinds: Record<BoardKind, BoardKindRules> = {
  lecture: {
    operation: 'learning.read',
    canvasBody: z.strictObject({ revision: revisionField.nullable(), items: canvasItemsInput.items }),
    scope: inference => `WITH board_scope AS (
      SELECT l.id, l.learning_id, l.publication, l.published_revision, guide.published_revision AS guide_revision
      FROM learning_lectures l JOIN learnings g ON g.id = l.learning_id JOIN collections c ON c.id = g.collection_id
      LEFT JOIN learning_guides guide ON guide.learning_id = g.id
      WHERE l.id = ?3 AND l.learning_id = ?4 AND ${lectureRead(inference ? 'ai.learning_explain' : 'learning.read')}
    )`,
    evidenceAccess: `o.lecture_revision = root.published_revision AND o.guide_revision IS root.guide_revision AND ${lectureEvidence}`,
    read: (c, board) => new LearningRepository(c).canvas(board.learningId, board.id),
    save: (c, board, items, revision) => new LearningRepository(c).saveCanvas(board.learningId, board.id, items, revision),
  },
  board: {
    operation: 'learning.boards',
    canvasBody: z.strictObject({ revision: revisionField, items: canvasItemsInput.items }),
    scope: inference => `WITH board_scope AS (
      SELECT b.id, b.learning_id FROM learning_boards b JOIN learnings g ON g.id = b.learning_id JOIN collections c ON c.id = g.collection_id
      WHERE b.id = ?3 AND b.learning_id = ?4
        AND ${inference ? ownBoard('b', `${learningAccess('learning.boards')} AND ${learningAccess('ai.learning_explain')}`, 'audience') : ownBoard()}
    )`,
    evidenceAccess: evidenceReadable('o.evidence', '(SELECT publication FROM learnings WHERE id = root.learning_id)', 'root.learning_id'),
    read: async (c, board) => (await new LearningBoardRepository(c).board(board.learningId, board.id))?.canvas ?? null,
    save: (c, board, items, revision) => new LearningBoardRepository(c).saveCanvas(board.learningId, board.id, revision, items),
  },
}
