import { dayMs, hourMs, minuteMs, type Locale } from '@testready/shared'

/** Calendar units by their length, largest first; a month and a year are their average lengths in days. */
const units = [
  ['year', 365 * dayMs], ['month', 30 * dayMs], ['week', 7 * dayMs], ['day', dayMs], ['hour', hourMs], ['minute', minuteMs],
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
