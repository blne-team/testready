import { env } from 'cloudflare:workers'
import type { BoardItem, MaterialReference } from '@testready/shared'
import { call, json } from './api'

/** Saves changes to the board whose items are at `itemsPath` over the revision the learner read: items put and ids removed. */
export const saveBoard = (cookie: string, itemsPath: string, revision: number, put: object[], remove: string[] = []) =>
  call(itemsPath, { cookie, method: 'PUT', body: { revision, put, remove } })

/**
 * Puts `item` on board `boardId` as a tutor item the learner kept, resting on `evidence` (none when null), stored as
 * keeping a proposal stores it, its bytes counted toward the board's (`learning_boards.item_bytes`).
 */
export function keptOnBoard(boardId: string, item: object & { id: string }, evidence: MaterialReference[] | null = null) {
  const stored = JSON.stringify(item)
  return env.DB.batch([
    env.DB.prepare('INSERT INTO board_items (board_id, id, item, evidence) VALUES (?, ?, ?, ?)').bind(boardId, item.id, stored, evidence && JSON.stringify(evidence)),
    env.DB.prepare('UPDATE learning_boards SET item_bytes = item_bytes + length(CAST(? AS BLOB)) WHERE id = ?').bind(stored, boardId),
  ])
}

/** Every item of the board at `itemsPath`, read page by page at one revision, with how many pages it took. */
export async function readBoard(cookie: string, itemsPath: string) {
  let page = (await json(await call(itemsPath, { cookie }))).content
  const { revision } = page
  const items: BoardItem[] = [...page.items]
  let pages = 1
  while (page.nextCursor) {
    page = (await json(await call(`${itemsPath}?cursor=${page.nextCursor}`, { cookie }))).content
    if (page.revision !== revision) throw new Error('The board changed while it was read')
    items.push(...page.items)
    pages++
  }
  return { revision: revision as number, items, pages }
}
