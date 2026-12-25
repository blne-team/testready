/**
 * The current time in epoch milliseconds, as SQL: the one clock of statements that compare stored times, which also holds
 * inside a batch, where a time bound from the Worker would have been read before the batch ran.
 */
export const sqlNow = "CAST(unixepoch('subsec') * 1000 AS INTEGER)"
