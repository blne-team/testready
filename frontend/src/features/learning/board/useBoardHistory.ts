import { computed, shallowRef, type Ref } from 'vue'
import equal from 'fast-deep-equal'
import { inBoardOrder, type BoardItem } from '@testready/shared'

/** How many of the learner's changes undo can take back. */
const historyLimit = 100

/** Items by id as they were (or became) in one change; undefined where the item was absent. */
type Patch = ReadonlyMap<string, BoardItem | undefined>
interface Change { before: Patch; after: Patch }

function difference(from: BoardItem[], to: BoardItem[]): Change {
  const was = new Map(from.map(item => [item.id, item]))
  const is = new Map(to.map(item => [item.id, item]))
  const before = new Map<string, BoardItem | undefined>()
  const after = new Map<string, BoardItem | undefined>()
  for (const id of new Set([...was.keys(), ...is.keys()])) {
    if (equal(was.get(id), is.get(id))) continue
    before.set(id, was.get(id))
    after.set(id, is.get(id))
  }
  return { before, after }
}

/** The items with a patch applied: patched items replaced or removed in place, and items the patch restores in board order. */
function patched(items: BoardItem[], patch: Patch) {
  const present = new Set(items.map(item => item.id))
  const restored = [...patch].flatMap(([id, item]) => !present.has(id) && item ? [item] : [])
  const kept = items.flatMap(item => patch.has(item.id) ? patch.get(item.id) ?? [] : [item])
  return restored.length ? inBoardOrder([...kept, ...restored]) : kept
}

/**
 * Undo and redo of the learner's own changes to a board. Each change keeps only the items it touched, so undoing it
 * leaves alone what changed meanwhile elsewhere (another tab, or the tutor's items). Changes with the same `key` in a row,
 * such as typing into one note, undo as one.
 */
export function useBoardHistory(items: Readonly<Ref<BoardItem[]>>, replace: (next: BoardItem[]) => boolean) {
  const past = shallowRef<Change[]>([])
  const future = shallowRef<Change[]>([])
  let open: string | undefined

  /** Replaces the items as a change the learner can undo; false when the board refused it. */
  function change(next: BoardItem[], key?: string) {
    const step = difference(items.value, next)
    if (!replace(next)) return false
    if (!step.before.size) return true
    const last = past.value.at(-1)
    if (key && key === open && last) {
      past.value = [...past.value.slice(0, -1), { before: new Map([...step.before, ...last.before]), after: new Map([...last.after, ...step.after]) }]
    } else past.value = [...past.value, step].slice(-historyLimit)
    open = key
    future.value = []
    return true
  }

  function move(from: typeof past, to: typeof past, side: keyof Change) {
    const step = from.value.at(-1)
    if (!step || !replace(patched(items.value, step[side]))) return
    from.value = from.value.slice(0, -1)
    to.value = [...to.value, step]
    open = undefined
  }

  return {
    change,
    undo: () => move(past, future, 'before'),
    redo: () => move(future, past, 'after'),
    /** Ends a run of keyed changes, so the next change undoes on its own. */
    seal: () => { open = undefined },
    canUndo: computed(() => past.value.length > 0),
    canRedo: computed(() => future.value.length > 0),
  }
}
