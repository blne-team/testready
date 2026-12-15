import { newId, pageLimits, type BoardChanges, type BoardView, type QuotaUse, type BoardItem, type BoardItemsPage, type LearningBoard, type LearningBoardSummary } from '@testready/shared'
import { learningAccess, liveAccount } from '../platform/access-sql'
import { learningFrom, ownWorkAllowed, ownWorkLearning, readableLearning, visibleLecture } from '../platform/learning-visibility'
import { cardLayout } from './card-layout'
import { LearningMistakeRepository, type MistakeSourceLabels } from './mistakes'
import {
  boardVersion, itemChange, itemRoom, itemsPage, itemStorage, itemsTextFull, itemWrites, pageStatement, tutorSliceOf, tutorSliceStatements,
} from './board-items'
import { AccountRepository } from '../platform/request'
import { quotaOf, quotaUse } from '../platform/quotas'

/** A learner's board, reached through its learning: board `id` of learning `learningId`. */
export interface BoardRef {
  learningId: string
  id: string
}

/** Board `b` in learning `g` of collection `c`, with the lecture `bl` a lecture's board is about. */
const fromBoard = `FROM learning_boards b JOIN learnings g ON g.id = b.learning_id JOIN collections c ON c.id = g.collection_id
  LEFT JOIN learning_lectures bl ON bl.id = b.lecture_id`
/** The publication whose cited sections tutor output on board `b` rests on: its lecture `bl`'s, or else its learning `g`'s. */
const citedPublication = 'CASE WHEN b.lecture_id IS NULL THEN g.publication ELSE bl.publication END'
/**
 * Every board as a row whose items are read with `itemVisible`: the board's columns and `cited`. A reader outside a
 * board's routes, such as the account export, reads a board through it.
 */
export const boardRows = `(SELECT b.*, ${citedPublication} AS cited ${fromBoard})`
/** Board `b` is board ?3 of learning ?4: a learner reaches a board only through its learning. */
const boardIn = 'b.id = ?3 AND b.learning_id = ?4'

/**
 * The one rule for who uses a board: the learner ?1, signed in with session ?2, uses their board `b` in learning `g` of
 * collection `c` when they can read the learning and, for their board on a lecture, the published lecture
 * (`learning.read`); a board of their own needs `learning.boards`. With `inference` they ask the tutor about the board,
 * which also needs `ai.learning_explain` and reaches the learning through its collection's audience alone. Every board
 * route, the board's images and the tutor's proposals reach a board through it, and a board is created only when the new
 * row would meet it.
 */
const boardAccess = (inference = false) => {
  const grants = (operation: 'learning.read' | 'learning.boards') =>
    liveAccount('?1', inference ? `${learningAccess(operation)} AND ${learningAccess('ai.learning_explain')}` : learningAccess(operation), '?2')
  return `b.user_id = ?1 AND ${readableLearning('g', 'c', '?1', inference ? 'audience' : 'preview')} AND CASE WHEN b.lecture_id IS NULL
    THEN ${grants('learning.boards')}
    ELSE ${grants('learning.read')} AND EXISTS (SELECT 1 FROM learning_lectures l WHERE l.id = b.lecture_id AND l.learning_id = g.id
      AND ${visibleLecture()}) END`
}


/**
 * Defines `board_scope`: the learner's board where `where` holds (board ?3 of learning ?4 by default) when the learner ?1,
 * signed in with session ?2, may use it (`boardAccess`), or ask the tutor about it with `inference`. A row holds the
 * board's revision, its display details, and `cited`: the publication whose cited sections tutor output
 * on the board rests on, its lecture's or else its learning's.
 */
export const boardScope = (inference: boolean, where = boardIn) => `WITH board_scope AS (
  SELECT b.id, b.learning_id, b.lecture_id, b.revision, COALESCE(b.title, json_extract(bl.publication, '$.title')) AS title,
    b.goal, b.details_revision, b.mistakes, json_extract(g.publication, '$.title') AS learning_title,
    ${citedPublication} AS cited
  ${fromBoard} WHERE ${where} AND ${boardAccess(inference)}
)`

/** SQL: the boards of their own the learner ?1 keeps in learning `g`, and their quota of them; lecture boards do not count. */
const ownBoards = '(SELECT COUNT(*) FROM learning_boards WHERE user_id = ?1 AND learning_id = g.id AND lecture_id IS NULL)'
const boardQuota = quotaOf('?1', 'boards')
/** The learner ?1 keeps fewer boards of their own in learning `g` than their quota. */
const belowLimit = `${ownBoards} < ${boardQuota}`

type DetailsRow = {
  id: string; title: string; goal: string; detailsRevision: number; learningId: string; learningTitle: string; lectureId: string | null
  mistakes: number
}

/** A learner's boards inside learnings: their own boards with titles and goals, and their boards on lectures. */
export class LearningBoardRepository extends AccountRepository {
  private async boardArgs({ id, learningId }: BoardRef) { return [...await this.args(), id, learningId] as const }

  /**
   * Creates board `id` in learning `learningId`: a board of the learner's own titled `title` (a Mistake board, `mistakes`,
   * with its `items`, within the learner's text quota) while they keep fewer than the limit, or their board on lecture
   * `lectureId`. Nothing changes when the id is taken or the learner already has the lecture's board. Returns whether it
   * made the board.
   */
  async create(learningId: string, id: string, place: { title: string } | { lectureId: string }, items: BoardItem[] = [], mistakes = false) {
    const token = newId()
    const changes = { put: items, remove: [] }
    const { ids, bytes } = itemChange(changes)
    const [created] = await this.db.batch([
      this.db.prepare(`INSERT INTO learning_boards (id, user_id, learning_id, lecture_id, title, mistakes, write_token)
        SELECT b.id, b.user_id, g.id, b.lecture_id, ?5, ?6, ?8
        FROM (SELECT ?4 AS id, ?1 AS user_id, ?3 AS learning_id, ?7 AS lecture_id) b
          JOIN learnings g ON g.id = b.learning_id JOIN collections c ON c.id = g.collection_id
        WHERE ${boardAccess()} AND (b.lecture_id IS NOT NULL OR ${belowLimit}) AND ${itemRoom('?1', '?4', '?9', '?10')}
        ON CONFLICT DO NOTHING`)
        .bind(...await this.args(), learningId, id, 'title' in place ? place.title : null, Number(mistakes),
          'lectureId' in place ? place.lectureId : null, token, ids, bytes),
      ...itemWrites(this.db, id, token, changes),
    ])
    return created!.meta.changes === 1
  }


  /** The id of the learner's board in the learning on lecture `lectureId`, if they have it. */
  async lectureBoardId(learningId: string, lectureId: string) {
    return this.db.prepare(`SELECT b.id ${fromBoard} WHERE b.lecture_id = ?3 AND b.learning_id = ?4 AND ${boardAccess()}`)
      .bind(...await this.args(), lectureId, learningId).first<string>('id')
  }

  /**
   * What the tutor is told about one of the learner's boards as it answers: its title, its goal (empty for none), and
   * whether it is a Mistake board; null when the board is gone or out of their reach. The goal lives on the board alone.
   */
  async tutorDetails(board: BoardRef) {
    const row = await this.db.prepare(`${boardScope(false)} SELECT root.title, root.goal, root.mistakes FROM board_scope root`)
      .bind(...await this.boardArgs(board)).first<{ title: string; goal: string; mistakes: number }>()
    return row && { board: row.title, goal: row.goal, ...(row.mistakes ? { mistakeBoard: true as const } : {}) }
  }

  /** Whether the learner may add boards of their own to the learning. */
  async boardsAllowed(learningId: string) {
    return !!await this.db.prepare(`${ownWorkLearning}`).bind(...await this.args(), learningId).first()
  }

  /** The learner's boards of their own in the learning and their quota, when they may add no more; null otherwise. */
  async atLimit(learningId: string): Promise<QuotaUse | null> {
    const row = await this.db.prepare(`SELECT ${ownBoards} AS used, ${boardQuota} AS quota ${learningFrom} WHERE ${ownWorkAllowed} AND NOT ${belowLimit}`)
      .bind(...await this.args(), learningId).first<{ used: number; quota: number }>()
    return row && quotaUse(row)
  }


  /**
   * Creates the Mistake board `id` titled `title` from the learner's open mistakes in learning `learningId`, every one of
   * them, laid out as they are now with each source named by its label in `sources`: whether it made it, 'none' when they
   * have none or cannot read the learning, and their stored text and its quota (`text`) when the board would take them
   * past it; nothing is made then.
   */
  async createMistakeBoard(learningId: string, id: string, title: string, sources: MistakeSourceLabels): Promise<boolean | 'none' | 'page_limit' | { text: QuotaUse }> {
    const mistakes = new LearningMistakeRepository({ db: this.db, actor: this.actor, session: this.session })
    let page = await mistakes.boardPage(learningId, sources, null)
    if (!page.rows.length && page.next === null) return 'none'
    const storage = await this.db.prepare(`SELECT used, quota FROM ${itemStorage('?1', '?2', "'[]'", '0')}`)
      .bind(this.actor, id).first<{ used: number; quota: number }>()
    if (!storage) return false
    const layout = cardLayout(title)
    const items: BoardItem[] = [layout.title]
    let bytes = itemChange({ put: items, remove: [] }).bytes
    for (let pages = 1; ; pages++) {
      for (const row of page.rows) {
        const added = layout.add(row)
        bytes += itemChange({ put: added, remove: [] }).bytes
        if (storage.used + bytes > storage.quota) return { text: quotaUse(storage) }
        items.push(...added)
      }
      if (page.next === null) break
      if (pages >= pageLimits.mistakeBoardPages) return 'page_limit'
      page = await mistakes.boardPage(learningId, sources, page.next)
    }
    if (items.length === 1) return 'none'
    if (await this.create(learningId, id, { title }, items, true)) return true
    const full = await itemsTextFull(this.db, this.actor, id, { put: items, remove: [] })
    return full ? { text: full } : false
  }

  /** The statement reading the board's details, a `DetailsRow`. */
  private details(scope: string) {
    return `${scope} SELECT root.id, root.title, root.goal, root.details_revision AS detailsRevision, root.learning_id AS learningId,
      root.learning_title AS learningTitle, root.lecture_id AS lectureId, root.mistakes FROM board_scope root`
  }

  /**
   * The board with its details and the first page of the items the learner sees on it (`itemsPage`), in one round trip;
   * null when it is gone or out of their reach.
   */
  async board(learningId: string, id: string): Promise<{ details: LearningBoard; content: BoardItemsPage } | null> {
    const args = await this.boardArgs({ learningId, id })
    const scope = boardScope(false)
    const [details, page] = await this.db.batch([this.db.prepare(this.details(scope)).bind(...args), pageStatement(this.db, scope, args, null)])
    const row = details!.results[0] as DetailsRow | undefined
    const content = itemsPage(page!.results)
    return row && content ? { details: { ...row, mistakes: row.mistakes === 1 }, content } : null
  }

  /** The board's details, or null when it is gone or out of the learner's reach. */
  async boardDetails(board: BoardRef): Promise<LearningBoard | null> {
    const row = await this.db.prepare(this.details(boardScope(false))).bind(...await this.boardArgs(board)).first<DetailsRow>()
    return row && { ...row, mistakes: row.mistakes === 1 }
  }

  /**
   * The learner's board on published lecture `lectureId` of the learning, if they have one, with the first page of the
   * items they see on it.
   */
  async lectureBoard(learningId: string, lectureId: string): Promise<{ id: string; content: BoardItemsPage } | null> {
    const args = [...await this.args(), lectureId, learningId]
    const scope = boardScope(false, 'b.lecture_id = ?3 AND b.learning_id = ?4')
    const [board, page] = await this.db.batch([this.db.prepare(`${scope} SELECT id FROM board_scope`).bind(...args), pageStatement(this.db, scope, args, null)])
    const id = (board!.results[0] as { id: string } | undefined)?.id
    const content = itemsPage(page!.results)
    return id && content ? { id, content } : null
  }

  /** A page of the items the learner sees on the board after item `after`, or null when it is gone or out of their reach. */
  async items(board: BoardRef, after: string | null) {
    const { results } = await pageStatement(this.db, boardScope(false), await this.boardArgs(board), after).all()
    return itemsPage(results)
  }

  /**
   * The part of the board the tutor reads with a question about it (`tutorSlice`): the selection, then the items nearest
   * `view`, within the site's budget; null when it is gone or out of the learner's reach.
   */
  async tutorSlice(board: BoardRef, selection: readonly string[], view: BoardView | null) {
    return tutorSliceOf(await this.db.batch([...tutorSliceStatements(this.db, boardScope(false), await this.boardArgs(board), selection, view)]))
  }

  /** The board's content version, read without its items, or null when it is gone or out of the learner's reach. */
  async version(board: BoardRef) {
    return boardVersion(this.db, boardScope(false), await this.boardArgs(board))
  }

  /** Deletes a board of the learner's own with its images and tutor proposals; its chats stay in the learning, about no board. */
  async remove(learningId: string, id: string) {
    const { results } = await this.db.prepare(`DELETE FROM learning_boards WHERE id IN (SELECT b.id ${fromBoard}
      WHERE ${boardIn} AND b.lecture_id IS NULL AND ${boardAccess()}) RETURNING id`).bind(...await this.boardArgs({ learningId, id })).all()
    return results.length === 1
  }

  /** Renames a board of the learner's own or changes its goal, over the details revision they read. */
  async saveDetails(learningId: string, id: string, revision: number, title: string, goal: string) {
    return this.db.prepare(`UPDATE learning_boards AS b SET title = ?6, goal = ?7, details_revision = details_revision + 1
      WHERE ${boardIn} AND b.lecture_id IS NULL AND b.details_revision = ?5 AND EXISTS (SELECT 1 FROM learnings g
        JOIN collections c ON c.id = g.collection_id WHERE g.id = b.learning_id AND ${boardAccess()})
      RETURNING id, title, goal, details_revision AS detailsRevision`)
      .bind(...await this.boardArgs({ learningId, id }), revision, title, goal).first<LearningBoardSummary>()
  }

  /**
   * Saves the learner's changes over `revision`, the revision they read, in one guarded batch: the items they put and the
   * ids they removed, within their text quota. An item put keeps the evidence stored with it, so a save neither adds nor
   * changes evidence, and kept tutor items the learner no longer sees stay on the board unless they remove them by id.
   * Returns the new revision, 'changed' when the board was saved since, their stored text and its quota (`text`) when the
   * save would take them past it, or null when it is gone or out of reach.
   */
  async saveItems(board: BoardRef, revision: number, changes: BoardChanges): Promise<{ revision: number } | 'changed' | { text: QuotaUse } | null> {
    const args = await this.boardArgs(board)
    const token = newId()
    const { ids, bytes } = itemChange(changes)
    const [saved] = await this.db.batch([
      this.db.prepare(`${boardScope(false)} UPDATE learning_boards SET revision = revision + 1, write_token = ?6
        WHERE id = (SELECT id FROM board_scope) AND revision = ?5 AND ${itemRoom('?1', '?3', '?7', '?8')} RETURNING revision`)
        .bind(...args, revision, token, ids, bytes),
      ...itemWrites(this.db, board.id, token, changes),
    ])
    const row = saved!.results[0] as { revision: number } | undefined
    if (row) return { revision: row.revision }
    // Saved meanwhile, past the learner's text quota, or out of reach since the learner read it.
    const details = await this.db.prepare(`${boardScope(false)} SELECT root.revision, storage.room, storage.used, storage.quota
      FROM board_scope root, ${itemStorage('?1', '?3', '?5', '?6')}`).bind(...args, ids, bytes)
      .first<{ revision: number; room: number; used: number; quota: number }>()
    if (!details) return null
    return details.revision === revision && !details.room ? { text: quotaUse(details) } : 'changed'
  }
}
