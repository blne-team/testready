export function upsert<T extends { id: string }>(items: T[], saved: T, index = items.length): T[] {
  const next = [...items]
  const existing = next.findIndex(item => item.id === saved.id)
  next.splice(existing === -1 ? index : existing, existing === -1 ? 0 : 1, saved)
  return next
}
