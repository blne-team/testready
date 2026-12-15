import {
  aiUsageEstimate, d1Limits, pageLimits, type BoardChanges, type BoardItem, type BoardItemsPage, type BoardView, type MaterialReference, type QuotaUse,
} from '@testready/shared'
import { bytePage, bytePageOf } from '../platform/http'
import { quotaUse, siteLimit, textStorageOf, textStorageRoom } from '../platform/quotas'
import { evidenceReadable } from './repository'
import { textUse } from './text-use'

/**
 * The items of learners' boards, one row of `board_items` each: the one place that reads and writes them. Every reader of
 * a board's items (its routes, the tutor's slice, the account export) reads them through `itemVisible`; every write (a learner's
 * save, a kept tutor proposal, a Mistake board) goes through `itemWrites`, in the batch of the guarded write that admits
 * it, which checks the learner's text quota for it (`itemChange`, `itemStorage`); and the images an item shows are found
 * with `imageOnBoard`.
 */

/**
 * SQL: the JSON array `evidence` of tutor output on the board `root` (a `board_scope` or `boardRows` row) rests only on
 * sources the learner ?1 can still read: their own materials in the learning, or sections the board's `cited` publication
 * cites.
 */
export const evidenceOnBoard = (evidence: string) => evidenceReadable(evidence, 'root.cited', 'root.learning_id')

/**
 * SQL: the item row `bi` of the board `root` is one the learner ?1 sees: their own items, which carry no evidence, and
 * kept tutor items whose evidence they can still read. Saved tutor output follows the current access to its sources here,
 * and only here.
 */
export const itemVisible = `(bi.evidence IS NULL OR ${evidenceOnBoard('bi.evidence')})`

/** SQL: the item of row `bi` as its board shows it, a kept tutor item with its evidence. */
export const itemShown = `CASE WHEN bi.evidence IS NULL THEN bi.item ELSE json_set(bi.item, '$.evidence', json(bi.evidence)) END`

/** SQL: an item of the board of image `i` (a `board_images` row) shows it. */
export const imageOnBoard = `EXISTS (SELECT 1 FROM board_items bi WHERE bi.board_id = i.board_id AND bi.media = i.id)`

/** A row of a page: the board's revision, and an item with where it starts in the page (`bytePage`); no item for an empty page. */
type PageRow = { revision: number; item: string | null; id: string | null; page_start: number }
/** A page of a board's items: at most `pageLimits.boardItems`, fewer once they hold `pageLimits.boardBytes` (at least one). */
const itemPageBounds = { count: pageLimits.boardItems, bytes: pageLimits.boardBytes }

/**
 * A page of the items the learner sees on the board of `scope` (SQL defining `board_scope`, bound with `args`), in board
 * order after the item `after` (null for the first page), as they show them (`itemShown`), within `itemPageBounds`: the
 * read stops one item past the page however large the board. Read it with `itemsPage`.
 */
export function pageStatement(db: D1Database, scope: string, args: readonly unknown[], after: string | null) {
  const next = args.length + 1
  const items = bytePage(`SELECT shown.id, shown.item, length(CAST(shown.item AS BLOB)) AS size FROM (
      SELECT bi.id, ${itemShown} AS item FROM board_scope root JOIN board_items bi ON bi.board_id = root.id
      WHERE bi.id > ?${next} AND ${itemVisible}) shown ORDER BY shown.id`, 'id', itemPageBounds)
  return db.prepare(`${scope} SELECT root.revision, page.id, page.item, page.page_start
    FROM board_scope root LEFT JOIN (${items}) page ORDER BY page.id`).bind(...args, after ?? '')
}

/** The page `pageStatement` read, or null when its scope held no board. */
export function itemsPage(results: unknown[]): BoardItemsPage | null {
  const rows = results as PageRow[]
  const [first] = rows
  if (!first) return null
  const { page, last } = bytePageOf(rows.filter(row => row.item !== null), itemPageBounds)
  return { revision: first.revision, items: page.map(row => JSON.parse(row.item!) as BoardItem), nextCursor: last ? last.id : null }
}

/**
 * The board revision covers content writes. Count and two independent sums fingerprint the set of items hidden by
 * evidence access even when access changes without a board write. The sums fit in SQLite integers at D1's database size.
 */
const visibilityVersion = `root.revision || ':' || (SELECT printf('%d:%d:%d', COUNT(*),
    COALESCE(SUM(bi.visibility_a), 0), COALESCE(SUM(bi.visibility_b), 0))
  FROM board_items bi WHERE bi.board_id = root.id AND bi.evidence IS NOT NULL AND NOT ${itemVisible})`

/** The content version of a board not made yet: empty at revision 0. */
export const unmadeBoardVersion = '0:0:0:0'

/** The content version of the board of `scope` (as `pageStatement`), read in SQL alone, or null when it held no board. */
export async function boardVersion(db: D1Database, scope: string, args: readonly unknown[]) {
  return db.prepare(`${scope} SELECT ${visibilityVersion} AS version FROM board_scope root`).bind(...args).first<string>('version')
}

/** The part of a board the tutor reads with a question (`tutorSlice`). */
export interface TutorSlice {
  /** The items it reads, in board order, with the evidence of kept tutor items. */
  items: BoardItem[]
  /** How many items the learner sees on the board that it does not read. */
  unread: number
  /** The board's content version (`boardVersion`). */
  version: string
}

/**
 * The statements that read the part of the board of `scope` (as `pageStatement`) the tutor reads with a question, chosen
 * in SQL so the Worker decodes only what it reads, however large the board: every selected item (`selection`), then the
 * items nearest `view` (the part of the board in view; without one, nearest the selected items, else the newest first)
 * while their JSON stays within the site's budget (`SiteLimitValues.tutorBoardTokens`, at
 * `aiUsageEstimate.charsPerToken`); and the board's content version with how many items the learner sees on it. A pen
 * stroke the learner did not select comes without its points, which the tutor neither reads nor changes, so it costs
 * its box alone. Run them in one batch and read the results with `tutorSliceOf`.
 */
export function tutorSliceStatements(db: D1Database, scope: string, args: readonly unknown[], selection: readonly string[], view: BoardView | null) {
  const next = args.length + 1
  const box = (field: string) => `json_extract(bi.item, '$.box.${field}')`
  const center = (axis: 'x' | 'y') => `(${box(axis)} + ${box(axis === 'x' ? 'width' : 'height')} / 2.0)`
  const chosenCenter = (axis: 'x' | 'y') => `(SELECT AVG(${center(axis)}) FROM board_items bi
    WHERE bi.board_id = (SELECT id FROM board_scope) AND bi.id IN (SELECT id FROM chosen))`
  return [
    db.prepare(`${scope},
      chosen AS (SELECT bi.id FROM board_scope root JOIN board_items bi ON bi.board_id = root.id
        WHERE bi.id IN (SELECT value FROM json_each(?${next})) AND ${itemVisible}),
      focus AS (SELECT COALESCE(?${next + 1}, ${chosenCenter('x')}) AS x, COALESCE(?${next + 2}, ${chosenCenter('y')}) AS y),
      seen AS (SELECT bi.id, bi.evidence, bi.id IN (SELECT id FROM chosen) AS selected,
          CASE WHEN json_extract(bi.item, '$.kind') = 'stroke' AND bi.id NOT IN (SELECT id FROM chosen)
            THEN json_remove(bi.item, '$.points') ELSE bi.item END AS item,
          (${center('x')} - focus.x) * (${center('x')} - focus.x) + (${center('y')} - focus.y) * (${center('y')} - focus.y) AS distance
        FROM board_scope root JOIN board_items bi ON bi.board_id = root.id CROSS JOIN focus WHERE ${itemVisible}),
      ranked AS (SELECT seen.*, SUM(length(item)) OVER (ORDER BY selected DESC, distance, id DESC ROWS UNBOUNDED PRECEDING) AS running FROM seen)
    SELECT item, evidence FROM ranked
    WHERE selected OR running <= ${siteLimit('tutor_board_tokens')} * ${aiUsageEstimate.charsPerToken} ORDER BY id`)
      .bind(...args, JSON.stringify(selection), view && view.x + view.width / 2, view && view.y + view.height / 2),
    db.prepare(`${scope} SELECT ${visibilityVersion} AS version, (SELECT COUNT(*) FROM board_items bi WHERE bi.board_id = root.id AND ${itemVisible}) AS total
      FROM board_scope root`).bind(...args),
  ] as const
}

/** The part of a board the tutor reads, from the results of `tutorSliceStatements`; null when their scope held no board. */
export function tutorSliceOf([slice, board]: readonly { results: unknown[] }[]): TutorSlice | null {
  const found = board!.results[0] as { version: string; total: number } | undefined
  if (!found) return null
  const items = (slice!.results as { item: string; evidence: string | null }[]).map(row =>
    ({ ...JSON.parse(row.item) as BoardItem, ...row.evidence !== null && { evidence: JSON.parse(row.evidence) as MaterialReference[] } }))
  return { items, unread: found.total - items.length, version: found.version }
}

/** An item as its row keeps it (`board_items.item`): without its evidence, which the row keeps apart. */
const storedItem = ({ evidence: _evidence, ...item }: BoardItem) => JSON.stringify(item)

const utf8 = new TextEncoder()

/**
 * What `changes` add to a board's stored text, bound as a guarded write checks it (`itemStorage`): `bytes`, the size of
 * the items put as their rows keep them, and `ids`, a JSON array of the items they replace or remove.
 */
export function itemChange({ put, remove }: BoardChanges) {
  return { bytes: put.reduce((sum, item) => sum + utf8.encode(storedItem(item)).length, 0), ids: JSON.stringify([...put.map(item => item.id), ...remove]) }
}

/**
 * SQL: a one-row table `storage` of the learner `account`'s stored text (`textStorageOf`) with room for a change to board
 * `board` (`itemChange`, its `ids` and `bytes` bound as the SQL expressions `ids` and `bytes`): what it puts, less the
 * items it replaces or removes.
 */
export const itemStorage = (account: string, board: string, ids: string, bytes: string) => textStorageOf(textUse, account, itemGrowth(board, ids, bytes))

/** SQL: the learner `account` has room in their text quota for a change to board `board` (as `itemStorage`). */
export const itemRoom = (account: string, board: string, ids: string, bytes: string) => textStorageRoom(textUse, account, itemGrowth(board, ids, bytes))

/**
 * The learner `actor`'s stored text and their quota when `changes` to board `board` (a new one's included) would take
 * them past it, as a guarded write refused it; null otherwise.
 */
export async function itemsTextFull(db: D1Database, actor: string, board: string, changes: BoardChanges): Promise<QuotaUse | null> {
  const { ids, bytes } = itemChange(changes)
  const row = await db.prepare(`SELECT storage.used, storage.quota FROM ${itemStorage('?1', '?2', '?3', '?4')} WHERE NOT storage.room`)
    .bind(actor, board, ids, bytes).first<{ used: number; quota: number }>()
  return row && quotaUse(row)
}

/** SQL: the bytes a change adds to board `board`'s items: `bytes` put, less the stored items of `ids` it replaces or removes. */
const itemGrowth = (board: string, ids: string, bytes: string) => `(${bytes} - ${storedBytes(board, `(SELECT value FROM json_each(${ids}))`)})`

/** SQL: the size of the stored items of board `board` (SQL) whose ids `ids` (a SQL list) names, as `learning_boards.item_bytes` counts them. */
const storedBytes = (board: string, ids: string) =>
  `COALESCE((SELECT SUM(length(CAST(bi.item AS BLOB))) FROM board_items bi WHERE bi.board_id = ${board} AND bi.id IN ${ids}), 0)`

/** JSON arrays of the values, each within `d1Limits.chunkBytes` (or one value alone), to bind as one statement's rows. */
function chunks(values: string[]) {
  const encoder = new TextEncoder()
  const groups: string[][] = []
  let size = 0
  for (const value of values) {
    const bytes = encoder.encode(value).length + 1
    if (!groups.length || size + bytes > d1Limits.chunkBytes) {
      groups.push([])
      size = 0
    }
    groups.at(-1)!.push(value)
    size += bytes
  }
  return groups.map(group => `[${group.join(',')}]`)
}

/**
 * The statements that apply `changes` to board `board`, for the batch of the guarded write that set the board's
 * `write_token` to `token`: they change nothing unless that write did. Items are put as given, keeping the evidence stored
 * with them, or with `evidence` when a tutor proposal is kept (none when it rests on nothing); removed items go; and the
 * board's `item_bytes` follows the size of its rows. Rows are bound as JSON in chunks within D1's bounds (`d1Limits`), so
 * a write holds any number of items.
 */
export function itemWrites(db: D1Database, board: string, token: string, { put, remove }: BoardChanges, evidence?: MaterialReference[]) {
  const written = 'EXISTS (SELECT 1 FROM learning_boards WHERE id = ?1 AND write_token = ?2)'
  const kept = evidence === undefined ? '' : ', evidence = excluded.evidence'
  // The size of a chunk's rows as they are written (`j.value`), less the rows they replace or remove.
  const counted = (added: string, ids: string) => db.prepare(`UPDATE learning_boards SET item_bytes = item_bytes + ${added}
    - ${storedBytes('?1', ids)} WHERE id = ?1 AND write_token = ?2`)
  return [
    ...chunks(put.map(storedItem)).flatMap(rows => [
      counted(`(SELECT SUM(length(CAST(j.value AS BLOB))) FROM json_each(?3) j)`, `(SELECT json_extract(j.value, '$.id') FROM json_each(?3) j)`)
        .bind(board, token, rows),
      db.prepare(`INSERT INTO board_items (board_id, id, item, evidence) SELECT ?1, json_extract(j.value, '$.id'), j.value, ?4 FROM json_each(?3) j
        WHERE ${written} ON CONFLICT (board_id, id) DO UPDATE SET item = excluded.item${kept}`)
        .bind(board, token, rows, evidence?.length ? JSON.stringify(evidence) : null),
    ]),
    ...chunks(remove.map(id => JSON.stringify(id))).flatMap(ids => [
      counted('0', '(SELECT value FROM json_each(?3))').bind(board, token, ids),
      db.prepare(`DELETE FROM board_items WHERE board_id = ?1 AND id IN (SELECT value FROM json_each(?3)) AND ${written}`).bind(board, token, ids),
    ]),
  ]
}
