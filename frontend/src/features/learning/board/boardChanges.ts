import equal from 'fast-deep-equal'
import { inBoardOrder, packBatches, plotExpressionChars, plotLimits, requestBodyLimits, type BoardChanges, type BoardItem } from '@testready/shared'

/** A board's items by id, as last saved or read. */
export type SavedItems = ReadonlyMap<string, BoardItem>

/** What changed from the `saved` items to `items`: the items added or changed, and the ids of the items removed. */
export function boardChanges(saved: SavedItems, items: readonly BoardItem[]): BoardChanges {
  const present = new Set<string>()
  const put: BoardItem[] = []
  for (const item of items) {
    present.add(item.id)
    const before = saved.get(item.id)
    if (before !== item && !equal(before, item)) put.push(item)
  }
  return { put, remove: [...saved.keys()].filter(id => !present.has(id)) }
}

/** The `saved` items once `changes` are saved. */
export function withChanges(saved: SavedItems, { put, remove }: BoardChanges): SavedItems {
  const next = new Map(saved)
  for (const item of put) next.set(item.id, item)
  for (const id of remove) next.delete(id)
  return next
}

/** A change a save carries: an item to put, or the id of one to remove. */
type BoardChange = { put: BoardItem } | { remove: string }

/**
 * Changes as the saves the Worker takes, in order: each within `requestBodyLimits.board` and its plots' expressions within
 * `plotLimits.saveExpressionChars`, as many as the changes need. An item larger than one save holds goes alone, and the
 * Worker refuses it (`board_save_too_large`). Sizes count an item's evidence, which the connection leaves out of the save
 * as only the Worker writes it.
 */
export function boardSaves({ put, remove }: BoardChanges): BoardChanges[] {
  const changes: BoardChange[] = [...put.map(item => ({ put: item })), ...remove.map(id => ({ remove: id }))]
  const batches = packBatches(changes, {
    envelopeBytes: new TextEncoder().encode(JSON.stringify({ revision: Number.MAX_SAFE_INTEGER, put: [], remove: [] })).length,
    maxBytes: requestBodyLimits.board,
    entryBytes: change => new TextEncoder().encode(JSON.stringify('put' in change ? change.put : change.remove)).length + 1,
    budgets: [{ of: change => 'put' in change ? plotExpressionChars([change.put]) : 0, max: plotLimits.saveExpressionChars }],
  })
  return batches.map(batch => ({
    put: batch.flatMap(change => 'put' in change ? [change.put] : []),
    remove: batch.flatMap(change => 'remove' in change ? [change.remove] : []),
  }))
}

/**
 * The learner's items (`local`) and the items saved elsewhere since (`remote`), both changed from `base`, merged in board
 * order: a change made on one side only is kept; where both changed one item differently, `keepLocal` chooses, and the
 * conflicts are counted.
 */
export function mergeBoards(base: Iterable<BoardItem>, local: readonly BoardItem[], remote: readonly BoardItem[], keepLocal: boolean) {
  const before = new Map([...base].map(item => [item.id, item]))
  const mine = new Map(local.map(item => [item.id, item]))
  const theirs = new Map(remote.map(item => [item.id, item]))
  let conflicts = 0
  const items = [...new Set([...theirs.keys(), ...mine.keys(), ...before.keys()])].flatMap(id => {
    const original = before.get(id)
    const a = mine.get(id)
    const b = theirs.get(id)
    if (equal(a, original)) return b ? [b] : []
    if (equal(b, original) || equal(a, b)) return a ? [a] : []
    conflicts++
    const chosen = keepLocal ? a : b
    return chosen ? [chosen] : []
  })
  return { items: inBoardOrder(items), conflicts }
}
