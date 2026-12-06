/** Item text starts at its normal size and shrinks to fit its box, down to a still readable size; captions stay small. */
export const itemText = { font: 'system-ui', note: 16, label: 15, caption: 12, min: 10, lineHeight: 1.25 } as const
/** The gap between a shape's edge and its text. */
export const textInset = 6
const measure = document.createElement('canvas').getContext('2d')!
/** Fitted sizes kept for the texts and boxes measured most recently: enough for a full board, bounded as items are edited. */
const fittedSizeCache = 1000
const fittedSizes = new Map<string, number>()

/** The largest size at which the text, wrapped at words, fits the box without breaking a word. */
export function fittedSize(text: string, width: number, height: number, size: number) {
  const key = `${size}|${width}|${height}|${text}`
  const known = fittedSizes.get(key)
  if (known) {
    fittedSizes.delete(key)
    fittedSizes.set(key, known)
    return known
  }
  const words = text.split(/\s+/).filter(Boolean)
  let fitted: number = itemText.min
  for (let candidate = size; candidate > itemText.min; candidate--) {
    measure.font = `${candidate}px ${itemText.font}`
    const space = measure.measureText(' ').width
    let lines = 1
    let line = 0
    const fits = words.every(word => {
      const wordWidth = measure.measureText(word).width
      if (wordWidth > width) return false
      if (line && line + space + wordWidth > width) {
        lines++
        line = wordWidth
      } else line += (line ? space : 0) + wordWidth
      return true
    })
    if (fits && lines * candidate * itemText.lineHeight <= height) {
      fitted = candidate
      break
    }
  }
  fittedSizes.set(key, fitted)
  if (fittedSizes.size > fittedSizeCache) fittedSizes.delete(fittedSizes.keys().next().value!)
  return fitted
}
