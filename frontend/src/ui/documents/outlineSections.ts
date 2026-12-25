import { materialLimits, materialSectionLimits, newId, type MaterialSection, type MaterialTextFormat, type ReadSection } from '@testready/shared'

/** A block of a document as the browser reads it: a heading at `level` (1 is the top), or a paragraph of text. */
export type DocumentBlock = { heading: string; level: number } | { text: string }

/**
 * `text` within `max` characters: whole, or cut after its last word that fits, with an ellipsis; a first word longer than
 * that is cut where the room ends.
 */
function wordsWithin(text: string, max: number) {
  if (text.length <= max) return text
  const room = max - 1
  let end = 0
  for (const { index, segment } of new Intl.Segmenter(undefined, { granularity: 'word' }).segment(text)) {
    if (index + segment.length > room) break
    end = index + segment.length
  }
  // A cut inside a character written in two code units leaves its first unit out too.
  const kept = text.slice(0, end).trimEnd() || text.slice(0, room).replace(/[\uD800-\uDBFF]$/, '')
  return `${kept}…`
}

/**
 * The locator of a heading path: its headings from the top, or the last heading alone when the path is longer than a
 * locator may be, cut between words when even that is.
 */
function headingLocator(path: string[]) {
  const joined = path.join(' › ')
  return joined.length <= materialLimits.locator ? joined : wordsWithin(path.at(-1)!, materialLimits.locator)
}

/**
 * The sections of a document by its headings (Markdown, HTML, Word, OpenDocument, EPUB), in Markdown: each heading starts
 * a section named by its path of headings, and holds the text up to the next heading. A heading with no text of its own before the
 * next one only names the sections under it. Text before the first heading is a section without a locator. A document
 * keeps every heading it has, however many.
 */
export function outlineSections(blocks: DocumentBlock[]): ReadSection[] {
  const sections: ReadSection[] = []
  const path: { level: number; heading: string }[] = []
  let current: { locator: string; lines: string[] } = { locator: '', lines: [] }
  const close = () => {
    const text = current.lines.join('\n\n').trim()
    if (text) sections.push({ locator: current.locator, text, format: 'markdown' })
  }
  for (const block of blocks) {
    if ('text' in block) {
      current.lines.push(block.text)
      continue
    }
    close()
    while (path.length && path.at(-1)!.level >= block.level) path.pop()
    path.push(block)
    current = { locator: headingLocator(path.map(entry => entry.heading)), lines: [] }
  }
  close()
  return sections
}

/** A unit of a document without structure of its own: a paragraph, a row or a record, with the numbers of its first and last line, row or record. */
export interface DocumentUnit { text: string; first: number; last: number }

/**
 * The sections of a document without structure of its own (plain text, a sheet, JSON or XML): its `units` in order, as
 * many whole units in a section as fit `materialSectionLimits.splitChars` (a longer unit is a section of its own, which
 * `fittedSections` cuts), each after `head` (a sheet's header row, repeated in every section of its rows), in `format`,
 * and named by `locator` from its first unit's first number to its last unit's last.
 */
export function sizedSections(units: DocumentUnit[], locator: (first: number, last: number) => string, separator: string, format: MaterialTextFormat,
  head = ''): ReadSection[] {
  const sections: ReadSection[] = []
  let gathered: DocumentUnit[] = []
  let length = head.length
  const close = () => {
    if (!gathered.length) return
    const text = gathered.map(unit => unit.text).join(separator)
    sections.push({ locator: locator(gathered[0]!.first, gathered.at(-1)!.last), text: head ? `${head}${separator}${text}` : text, format })
    gathered = []
    length = head.length
  }
  for (const unit of units) {
    if (gathered.length && length + separator.length + unit.text.length > materialSectionLimits.splitChars) close()
    gathered.push(unit)
    length += separator.length + unit.text.length
  }
  close()
  return sections
}

/** The paragraphs of plain text (separated by empty lines), each with its first and last line's number from 1. */
export function paragraphUnits(text: string): DocumentUnit[] {
  const units: DocumentUnit[] = []
  let lines: string[] = []
  let first = 0
  text.split(/\r\n?|\n/).forEach((line, index) => {
    if (line.trim()) {
      if (!lines.length) first = index + 1
      lines.push(line.trimEnd())
      return
    }
    if (lines.length) units.push({ text: lines.join('\n'), first, last: first + lines.length - 1 })
    lines = []
  })
  if (lines.length) units.push({ text: lines.join('\n'), first, last: first + lines.length - 1 })
  return units
}

/** Where `text` (longer than `limit`) is cut at most `limit` in: the last paragraph end, else line end, else space, else `limit`. */
function cutPoint(text: string, limit: number) {
  for (const separator of ['\n\n', '\n', ' ']) {
    const at = text.lastIndexOf(separator, limit - separator.length)
    if (at > 0) return at + separator.length
  }
  return /[\uD800-\uDBFF]/.test(text[limit - 1]!) ? limit - 1 : limit
}

/**
 * `sections` with each one longer than a save's batch of text (`materialSectionLimits.batchChars`) split into parts at
 * paragraph ends (else line ends, else spaces), each keeping its locator, format, page and moment: every word is kept, and every
 * section fits a batch.
 */
export function fittedSections(sections: ReadSection[]): ReadSection[] {
  return sections.flatMap(section => {
    const parts: ReadSection[] = []
    let rest = section.text
    while (rest.length > materialSectionLimits.batchChars) {
      const at = cutPoint(rest, materialSectionLimits.batchChars)
      parts.push({ ...section, text: rest.slice(0, at).trim() })
      rest = rest.slice(at).trim()
    }
    if (rest) parts.push({ ...section, text: rest })
    return parts.filter(part => part.text)
  })
}

/** Split long edits like imports. Keep the original section id on its first part and give each continuation its own. */
export function fittedDraftSections(sections: MaterialSection[]): MaterialSection[] {
  return sections.flatMap(section => section.text.length <= materialSectionLimits.batchChars ? [section] :
    fittedSections([section]).map((part, index) => ({ ...part, id: index === 0 ? section.id : newId() })))
}
