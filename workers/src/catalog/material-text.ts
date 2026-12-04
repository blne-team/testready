import type { StudyMaterialInput } from '@testready/shared'

const segmenter = new Intl.Segmenter('und', { granularity: 'word' })
const commonWords = new Set(['a', 'an', 'and', 'are', 'as', 'at', 'be', 'by', 'for', 'from',
  'how', 'in', 'is', 'it', 'of', 'on', 'or', 'that', 'the', 'to', 'was', 'what', 'when', 'which', 'with'])

function words(text: string) {
  return Array.from(segmenter.segment(text.normalize('NFKC')), token => token.isWordLike ? token.segment.toLowerCase() : '')
    .filter(Boolean)
}

export function materialQuery(text: string) {
  const terms = [...new Set(words(text).filter(term => !commonWords.has(term)))].slice(0, 24)
  return terms.map(term => '"' + term.replaceAll('"', '""') + '"').join(' OR ')
}

const passageChars = 1_200
const overlap = 140

/** Splits material sections into overlapping searchable passages. Personal sources have no edition. */
export function materialPassages(material: Pick<StudyMaterialInput, 'title' | 'sections'> & { edition?: string }) {
  return material.sections.flatMap(({ id, locator, text }) => {
    const passages: { sectionId: string; locator: string; body: string; terms: string }[] = []
    let start = 0
    while (start < text.length) {
      const upper = Math.min(start + passageChars, text.length)
      const paragraph = text.lastIndexOf('\n', upper)
      const space = text.lastIndexOf(' ', upper)
      let end = upper === text.length ? upper : [paragraph, space, upper].find(position => position > start + passageChars * 0.72)!
      if (/[\uD800-\uDBFF]/.test(text[end - 1]!)) end--
      const body = text.slice(start, end).trim()
      if (body) passages.push({ sectionId: id, locator, body, terms: words([material.title, material.edition ?? '', locator, body].join(' ')).join(' ') })
      if (upper === text.length) break
      start = end - overlap
      if (/[\uDC00-\uDFFF]/.test(text[start]!)) start--
    }
    return passages
  })
}
