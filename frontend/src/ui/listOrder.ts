/**
 * The order the Worker lists named rows in, as a sort comparator: by `label` (a title or name) without regard to case,
 * then by id.
 */
export const labelOrder = <T extends { id: string }>(locale: string, label: (row: T) => string) => (a: T, b: T) =>
  label(a).localeCompare(label(b), locale, { sensitivity: 'base' }) || (a.id < b.id ? -1 : 1)
