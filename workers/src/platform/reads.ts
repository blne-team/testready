/**
 * A D1 read that runs alone or in one batch with others: its statement, and how its rows become the value it reads. Reads
 * a route needs together go to D1 in one `readBatch`, which Workers count as one subrequest.
 */
export interface Read<T> {
  statement: D1PreparedStatement
  value(rows: unknown[]): T
}

/** The read of `statement`, whose rows are `Row`s, as `value` makes them into one value. */
export const read = <Row, T>(statement: D1PreparedStatement, value: (rows: Row[]) => T): Read<T> =>
  ({ statement, value: rows => value(rows as Row[]) })

/** The value of `reading`, run alone. */
export async function readAlone<T>(reading: Read<T>) {
  return reading.value((await reading.statement.all()).results)
}

type Values<R extends readonly Read<unknown>[]> = { [K in keyof R]: R[K] extends Read<infer T> ? T : never }

/** The values of `reads`, run in one batch, in their order. */
export async function readBatch<const R extends readonly Read<unknown>[]>(db: D1Database, reads: R): Promise<Values<R>> {
  const results = await db.batch(reads.map(reading => reading.statement))
  return reads.map((reading, index) => reading.value(results[index]!.results)) as Values<R>
}
