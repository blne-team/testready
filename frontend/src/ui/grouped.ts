/** `rows` in their order, together under the group `of` names, for a list already sorted by it. */
export function grouped<Row, Group extends { id: string }>(rows: readonly Row[], of: (row: Row) => Group) {
  const groups: { group: Group; rows: Row[] }[] = []
  for (const row of rows) {
    const group = of(row)
    const last = groups.at(-1)
    if (last?.group.id === group.id) last.rows.push(row)
    else groups.push({ group, rows: [row] })
  }
  return groups
}
