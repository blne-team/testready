import type { Locale, StudyMaterialInput } from '@testready/shared'
// A subpath without dependencies, so the seed script can run this module under Node.
import { searchLimits } from '@testready/shared/search'
import { ara, deu, eng, fra, jpn, kor, rus, spa, zho } from 'stopword'

const segmenter = new Intl.Segmenter('und', { granularity: 'word' })
/** Common words a material search ignores, from the stopword list of each supported content language. */
const commonWords: Record<Locale, ReadonlySet<string>> = {
  ar: new Set(ara), de: new Set(deu), en: new Set(eng), es: new Set(spa), fr: new Set(fra),
  ja: new Set(jpn), ko: new Set(kor), ru: new Set(rus), zh: new Set(zho), 'zh-TW': new Set(zho),
}

function words(text: string) {
  return Array.from(segmenter.segment(text.normalize('NFKC')), token => token.isWordLike ? token.segment.toLowerCase() : '')
    .filter(Boolean)
}

/** An FTS query for the words of `text`, leaving out the common words of the site's content language. */
export function materialQuery(text: string, contentLocale: Locale) {
  const ignored = commonWords[contentLocale]
  const terms = [...new Set(words(text).filter(term => !ignored.has(term)))].slice(0, searchLimits.materialTerms)
  return terms.map(term => '"' + term.replaceAll('"', '""') + '"').join(' OR ')
}

const { passageChars, passageOverlap } = searchLimits
/** A passage ends at the last paragraph or word break past this share of its length, or mid-word when there is none. */
const breakAfter = 0.72

/** Splits material sections into overlapping searchable passages. Personal sources have no edition. */
export function materialPassages(material: Pick<StudyMaterialInput, 'title' | 'sections'> & { edition?: string }) {
  return material.sections.flatMap(({ id, locator, text }) => {
    const passages: { sectionId: string; locator: string; body: string; terms: string }[] = []
    let start = 0
    while (start < text.length) {
      const upper = Math.min(start + passageChars, text.length)
      const paragraph = text.lastIndexOf('\n', upper)
      const space = text.lastIndexOf(' ', upper)
      let end = upper === text.length ? upper : [paragraph, space, upper].find(position => position > start + passageChars * breakAfter)!
      if (/[\uD800-\uDBFF]/.test(text[end - 1]!)) end--
      const body = text.slice(start, end).trim()
      if (body) passages.push({ sectionId: id, locator, body, terms: words([material.title, material.edition ?? '', locator, body].join(' ')).join(' ') })
      if (upper === text.length) break
      start = end - passageOverlap
      if (/[\uDC00-\uDFFF]/.test(text[start]!)) start--
    }
    return passages
  })
}
