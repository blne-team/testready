import type { Locale } from '@testready/shared'

const units = [
  ['year', 365 * 24 * 3600_000], ['month', 30 * 24 * 3600_000], ['week', 7 * 24 * 3600_000],
  ['day', 24 * 3600_000], ['hour', 3600_000], ['minute', 60_000],
] as const

/** "3 days ago", "yesterday", "just now" in the reader's language. */
export function relativeTime(time: number, locale: Locale, now = Date.now()) {
  const format = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' })
  const elapsed = time - now
  for (const [unit, size] of units) {
    if (Math.abs(elapsed) >= size) return format.format(Math.round(elapsed / size), unit)
  }
  return format.format(0, 'minute')
}
