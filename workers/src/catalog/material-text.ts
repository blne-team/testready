import { searchLimits, type ItemView, type Locale, type MaterialContent, type MaterialSection, type MaterialTextFormat } from '@testready/shared'
import { ara, deu, eng, fra, jpn, kor, rus, spa, zho } from 'stopword'

/**
 * The text of the catalog's full-text search, for material passages and practice questions alike: each index keeps
 * the words of its text as `Intl.Segmenter` splits them in any language (Chinese and Japanese included), and a search asks
 * for any of the words of its query except the common words of the site's content language, ranked by bm25.
 */

const segmenter = new Intl.Segmenter('und', { granularity: 'word' })
/** Common words a search ignores, from the stopword list of each supported content language. */
const commonWords: Record<Locale, ReadonlySet<string>> = {
  ar: new Set(ara), de: new Set(deu), en: new Set(eng), es: new Set(spa), fr: new Set(fra),
  ja: new Set(jpn), ko: new Set(kor), ru: new Set(rus), zh: new Set(zho),
}

function words(text: string) {
  return Array.from(segmenter.segment(text.normalize('NFKC')), token => token.isWordLike ? token.segment.toLowerCase() : '')
    .filter(Boolean)
}

/** The terms an index keeps for `texts`: their words, lowercased, separated by spaces. */
export const searchTerms = (...texts: string[]) => words(texts.join(' ')).join(' ')

/**
 * An FTS query for at most `maxTerms` distinct words of `text`, leaving out the common words of the site's content
 * language; empty when none is left.
 */
export function searchQuery(text: string, contentLocale: Locale, maxTerms: number) {
  const ignored = commonWords[contentLocale]
  const terms = [...new Set(words(text).filter(term => !ignored.has(term)))].slice(0, maxTerms)
  return terms.map(term => '"' + term.replaceAll('"', '""') + '"').join(' OR ')
}

/** An FTS query for material passages (`searchQuery`). */
export const materialQuery = (text: string, contentLocale: Locale) => searchQuery(text, contentLocale, searchLimits.materialTerms)

/**
 * The terms of a practice question's own text, its prompt and a choice's options, kept with the draft's question; Search
 * finds a released question by its set's title (`searchTerms`) followed by these (`releasedTerms`).
 */
export const questionTerms = ({ prompt, interaction }: ItemView) =>
  searchTerms(prompt, ...interaction.kind === 'choice' ? interaction.options.map(option => option.text) : [])

/** The search term every indexed text of organization `organization` begins with, so a query for it reads no other's. */
export const organizationTerm = (organization: string) => `org${organization.replaceAll('-', '')}`

/**
 * SQL: the terms Search finds a released question by, beginning with its organization's own (`organizationTerm`) and its
 * set's title terms (both in `titleTerms`, a SQL expression), followed by the question's own (`questionTerms`, a SQL
 * expression).
 */
export const releasedTerms = (titleTerms: string, terms: string) => `trim(${titleTerms} || ' ' || ${terms})`

const { passageChars, passageOverlap, passageBreakShare } = searchLimits

/**
 * Markup of Markdown text that reads as words to `Intl.Segmenter`: TeX environments and commands (`\begin{matrix}`,
 * `\frac`, `\left`) and the addresses of links and images. Its other markup (`|`, `*`, `#`, `$`, `---`) is no word.
 */
const markdownMarkup = /\\(?:begin|end)\{[^}]*\}|\\[A-Za-z]+|\]\([^)]*\)/g

/** The text of a passage its terms are taken from: a Markdown passage's words without its markup. */
const termText = (body: string, format: MaterialTextFormat) => format === 'markdown' ? body.replace(markdownMarkup, ' ') : body

/**
 * What every passage of a material of organization `organization` is found by beside its own words: the organization's own
 * term, and the material's title and edition.
 */
export const materialHeading = (organization: string, { title, edition }: Pick<MaterialContent, 'title' | 'edition'>) =>
  `${organizationTerm(organization)} ${searchTerms(title, edition)}`.trimEnd()

/**
 * Splits a material's sections into overlapping searchable passages, found by their locators and text (`words`) and the
 * material's `materialHeading`. A passage keeps its section's text as written, Markdown and all, for the tutor to read;
 * its words leave the markup out.
 */
export function materialPassages(sections: readonly Pick<MaterialSection, 'id' | 'locator' | 'text' | 'format'>[]) {
  return sections.flatMap(({ id, locator, text, format }) => {
    const passages: { sectionId: string; locator: string; body: string; words: string }[] = []
    let start = 0
    while (start < text.length) {
      const upper = Math.min(start + passageChars, text.length)
      const paragraph = text.lastIndexOf('\n', upper)
      const space = text.lastIndexOf(' ', upper)
      let end = upper === text.length ? upper : [paragraph, space, upper].find(position => position > start + passageChars * passageBreakShare)!
      if (/[\uD800-\uDBFF]/.test(text[end - 1]!)) end--
      const body = text.slice(start, end).trim()
      if (body) passages.push({ sectionId: id, locator, body, words: searchTerms(locator, termText(body, format)) })
      if (upper === text.length) break
      start = end - passageOverlap
      if (/[\uDC00-\uDFFF]/.test(text[start]!)) start--
    }
    return passages
  })
}
