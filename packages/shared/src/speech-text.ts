/** The pieces of `text` at `granularity`, in order, as Unicode's segmentation rules find them. */
const segments = (text: string, granularity: 'sentence' | 'word') =>
  Array.from(new Intl.Segmenter(undefined, { granularity }).segment(text), piece => piece.segment)

/**
 * `text` in the parts one speech request each says, in order, each at most `maxChars` characters: whole sentences gathered
 * while they fit, a longer sentence split between words, and a longer word at `maxChars`. Each part is a stretch of `text`,
 * trimmed.
 */
export function speechParts(text: string, maxChars: number): string[] {
  const parts: string[] = []
  let current = ''
  const add = (piece: string) => {
    if (current.trim() && (current + piece).trim().length > maxChars) {
      parts.push(current.trim())
      current = ''
    }
    current += piece
  }
  for (const sentence of segments(text, 'sentence')) {
    if (sentence.trim().length <= maxChars) add(sentence)
    else for (const word of segments(sentence, 'word')) {
      if (word.length <= maxChars) add(word)
      else for (let start = 0; start < word.length; start += maxChars) add(word.slice(start, start + maxChars))
    }
  }
  if (current.trim()) parts.push(current.trim())
  return parts
}
