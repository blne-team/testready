import { labelOrder } from '@/ui/listOrder'

/** `rows` with `row` in place of the row of the same id, or added, in the order the Worker lists them (`labelOrder`). */
export function withSavedRow<T extends { id: string }>(rows: readonly T[], row: T, locale: string, label: (row: T) => string) {
  return [...rows.filter(existing => existing.id !== row.id), row].sort(labelOrder(locale, label))
}

/** The label of a row named by its title, such as a collection, practice set, exam or material. */
export const byTitle = (row: { title: string }) => row.title
