import type { useI18nStore } from '@/i18n/store'

/** Units written against their number; every other stands a space away. */
const attached = /^[°%′″]/

/** A quantity of a lesson page as people read it: its number in the interface language, and its unit. A value that is not there is a dash. */
export function quantityText(i18n: ReturnType<typeof useI18nStore>, value: number, { unit, decimals }: { unit?: string; decimals?: number }) {
  if (!Number.isFinite(value)) return '—'
  // Zero is written without a minus, whichever side the rounded value came from.
  const number = i18n.n(Number(value.toFixed(decimals ?? 2)) || 0, { maximumFractionDigits: decimals ?? 2, ...decimals !== undefined && { minimumFractionDigits: decimals } })
  return unit ? `${number}${attached.test(unit) ? '' : '\u00a0'}${unit}` : number
}
