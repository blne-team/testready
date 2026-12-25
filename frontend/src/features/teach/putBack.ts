/** `rows` with `row` at place `at` again, where it was taken out. It may be there already, such as once the changes were discarded. */
export const putBack = <Row extends { id: string }>(rows: readonly Row[], at: number, row: Row): Row[] =>
  rows.some(({ id }) => id === row.id) ? [...rows] : [...rows.slice(0, at), row, ...rows.slice(at)]
