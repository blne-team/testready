/** `rows` with `row` in place of the row of the same id, or added, in title order as the Worker lists them. */
export function withSavedRow<T extends { id: string; title: string }>(rows: readonly T[], row: T, locale: string) {
  return [...rows.filter(existing => existing.id !== row.id), row]
    .sort((a, b) => a.title.localeCompare(b.title, locale, { sensitivity: 'base' }) || (a.id < b.id ? -1 : 1))
}
