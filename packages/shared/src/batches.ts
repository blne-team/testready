/** The size of `entry` as a JSON array element: its JSON in UTF-8 and the comma after it. */
const jsonEntryBytes = (entry: unknown) => new TextEncoder().encode(JSON.stringify(entry)).length + 1

/** How `packBatches` sizes a batch. */
export interface BatchPacking<T> {
  /** The size of a batch with no entries (the request around them), counted in each batch. */
  envelopeBytes: number
  /** The most a batch measures, its envelope included. */
  maxBytes: number
  /** The most entries a batch holds, when it has a count limit too. */
  maxEntries?: number
  /** The size of an entry in a batch; by default its JSON in UTF-8 and the comma after it. */
  entryBytes?: (entry: T) => number
  /**
   * What an entry adds to the envelope of its own batch and of every batch after it, such as its id in a lesson save's
   * `order`, which lists every page saved so far.
   */
  carriedBytes?: (entry: T) => number
  /** Further limits each batch keeps within: an entry's share of one (`of`) and the most a batch holds (`max`). */
  budgets?: readonly { of: (entry: T) => number; max: number }[]
}

/**
 * `entries` in batches, in order: each batch takes entries while its envelope (with what the entries so far carry) and
 * entries measure at most `maxBytes`, it holds at most `maxEntries`, and its entries stay within every budget. An entry
 * larger than a batch on its own goes alone, so the receiver refuses it by name. No entries make no batches.
 */
export function packBatches<T>(entries: readonly T[], {
  envelopeBytes, maxBytes, maxEntries = Infinity, entryBytes = jsonEntryBytes, carriedBytes = () => 0, budgets = [],
}: BatchPacking<T>): T[][] {
  const batches: T[][] = []
  let carried = 0
  let size = 0
  let spent: number[] = []
  for (const entry of entries) {
    const bytes = entryBytes(entry)
    const shares = budgets.map(budget => budget.of(entry))
    carried += carriedBytes(entry)
    const current = batches.at(-1)
    if (current && current.length < maxEntries && envelopeBytes + carried + size + bytes <= maxBytes
      && shares.every((share, index) => spent[index]! + share <= budgets[index]!.max)) {
      current.push(entry)
      size += bytes
      spent = spent.map((total, index) => total + shares[index]!)
    } else {
      batches.push([entry])
      size = bytes
      spent = shares
    }
  }
  return batches
}
