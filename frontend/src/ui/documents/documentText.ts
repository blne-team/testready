import type { useI18nStore } from '@/i18n/store'
import { materialFormatOf, type ReadSection } from '@testready/shared'
import type { PageRecognition } from './pdfText'
import { fittedSections, outlineSections, paragraphUnits, sizedSections, type DocumentBlock, type DocumentUnit } from './outlineSections'

/**
 * Reads a document in the browser into the sections of its own structure, the one way every document import reads a file
 * (design/learning.md §8): a PDF page by page, its scanned pages recognized on the device when the person accepts; the
 * headings of Markdown, HTML, Word, OpenDocument and EPUB documents (`outlineSections`), with their tables as Markdown
 * tables, their equations as LaTeX and their images noted by their alt text; a presentation slide by slide in its deck's
 * order, each with its speaker notes; a workbook's or CSV file's rows in ranges, each under its header row; and plain
 * text, JSON and XML in passages of whole paragraphs or records. Each section names its text's format: Markdown for the
 * formats with structure, plain for a PDF's text, plain text, JSON and XML (`MaterialTextFormat`). Audio and video are
 * not read here: their text is their transcript (`speech.ts`).
 */

/** How the sections and notes read from a document are named, in the interface language. */
interface SectionLabels {
  page: (page: number) => string
  slide: (slide: number) => string
  hiddenSlide: (slide: number) => string
  notes: string
  image: (alt: string) => string
  lines: (from: number, to: number) => string
  rows: (from: number, to: number) => string
  records: (from: number, to: number) => string
}

/** What reading a document needs beyond the file: its labels, and text recognition for a PDF's scanned pages. */
export interface DocumentReading extends PageRecognition {
  labels: SectionLabels
}

/**
 * How documents are read on this page: section names in the interface language (“Page 3”, “Slide 2”), text recognition in
 * the content language, offered with `offerRecognition`.
 */
export const documentReading = (i18n: ReturnType<typeof useI18nStore>, offerRecognition: DocumentReading['offerRecognition']): DocumentReading => ({
  labels: {
    page: n => i18n.t('materialPage', { n }),
    slide: n => i18n.t('materialSlide', { n }),
    hiddenSlide: n => i18n.t('materialSlideHidden', { n }),
    notes: i18n.t('materialSpeakerNotes'),
    image: alt => alt ? i18n.t('materialImage', { alt }) : i18n.t('materialImageUntitled'),
    lines: (from, to) => i18n.t('materialLines', { from, to }),
    rows: (from, to) => i18n.t('materialRows', { from, to }),
    records: (from, to) => i18n.t('materialRecords', { from, to }),
  },
  offerRecognition,
  recognizer: async () => (await import('./ocr')).textRecognizer(i18n.contentLocale),
})

type Reader = (file: File, reading: DocumentReading, signal: AbortSignal) => Promise<ReadSection[]>

const markdown: Reader = async file => outlineSections(await markdownBlocks(await file.text()))
const html: Reader = async (file, { labels }) => outlineSections(await htmlBlocks(await file.text(), labels))
const workbook: Reader = async (file, { labels }) => sheetSections(await file.arrayBuffer(), labels, true)
/** Plain text (a file's, or pasted) in plain sections of whole paragraphs named by their lines, each long one in parts that fit a batch. */
const textSections = (source: string, labels: SectionLabels) => fittedSections(sizedSections(paragraphUnits(source), labels.lines, '\n\n', 'plain'))

/** How the browser reads each document format, by extension. */
const readers: Record<string, Reader> = {
  pdf: async (file, reading, signal) => {
    const { extractPdfPages } = await import('./pdfText')
    return (await extractPdfPages(file, reading, signal)).map(({ number, text }) => ({ locator: reading.labels.page(number), text, format: 'plain', page: number }))
  },
  md: markdown, markdown,
  html, htm: html,
  txt: async (file, { labels }) => textSections(await file.text(), labels),
  csv: async (file, { labels }) => sheetSections(await file.text(), labels, false),
  json: async (file, { labels }) => {
    const source = await file.text()
    const records = jsonRecords(source)
    return records ? sizedSections(records, labels.records, '\n\n', 'plain') : textSections(source, labels)
  },
  xml: async (file, { labels }) => {
    const source = await file.text()
    const records = xmlRecords(source)
    return records ? sizedSections(records, labels.records, '\n\n', 'plain') : textSections(source, labels)
  },
  docx: async (file, { labels }) => outlineSections(await docxBlocks(await file.arrayBuffer(), labels)),
  odt: async (file, { labels }) => outlineSections(await odtBlocks(await file.arrayBuffer(), labels)),
  epub: async (file, { labels }) => outlineSections(await epubBlocks(await file.arrayBuffer(), labels)),
  pptx: async (file, { labels }) => slideSections(await file.arrayBuffer(), labels),
  xlsx: workbook, xlsm: workbook, xls: workbook, ods: workbook,
}

/**
 * The sections of a document by its structure, without empty ones, each long one in parts that fit a save's batch
 * (`fittedSections`). An unknown format, or a file that does not parse as its format, throws.
 */
export async function readSections(file: File, reading: DocumentReading, signal: AbortSignal): Promise<ReadSection[]> {
  const format = materialFormatOf(file.name)
  const read = format && Object.hasOwn(readers, format.extension) ? readers[format.extension] : undefined
  if (!read) throw new Error(`Unsupported document type: ${file.name}`)
  return fittedSections((await read(file, reading, signal)).map(section => ({ ...section, text: section.text.trim() })).filter(section => section.text))
}

/** The blocks of Markdown: its headings, and the source between them, kept as Markdown. */
async function markdownBlocks(source: string): Promise<DocumentBlock[]> {
  const { default: MarkdownIt } = await import('markdown-it')
  const lines = source.split('\n')
  const tokens = new MarkdownIt().parse(source, {})
  const blocks: DocumentBlock[] = []
  let line = 0
  tokens.forEach((token, index) => {
    if (token.type !== 'heading_open' || !token.map) return
    blocks.push({ text: lines.slice(line, token.map[0]).join('\n') })
    blocks.push({ heading: tokens[index + 1]?.content.trim() ?? '', level: Number(token.tag.slice(1)) })
    line = token.map[1]
  })
  blocks.push({ text: lines.slice(line).join('\n') })
  return blocks
}

/** A row of a Markdown table `width` cells wide, each cell's text on one line with its pipes escaped. */
const tableRow = (cells: string[], width: number) => `| ${Array.from({ length: width }, (_, index) =>
  (cells[index] ?? '').replace(/\s+/g, ' ').trim().replace(/\\/g, '\\\\').replace(/\|/g, '\\|')).join(' | ')} |`
/** The head of a Markdown table: its header row and the line under it. */
const tableHead = (cells: string[], width: number) => `${tableRow(cells, width)}\n|${' --- |'.repeat(width)}`

/** A table's rows of cell text as a Markdown table, its first row the header, every row as wide as the widest. */
function markdownTable(rows: string[][]): string {
  const width = Math.max(0, ...rows.map(row => row.length))
  if (!width) return ''
  return [tableHead(rows[0]!, width), ...rows.slice(1).map(row => tableRow(row, width))].join('\n')
}

/** An equation as Markdown math: an inline one between `$`, a displayed one between `$$`. */
const math = (latex: string, display: boolean) => latex.trim() ? (display ? `$$${latex.trim()}$$` : `$${latex.trim()}$`) : ''

/** A MathML element as Markdown math, read into LaTeX (mathml-to-latex), without its annotations (an editor's own source). */
async function mathmlText(element: Element) {
  const { MathMLToLaTeX } = await import('mathml-to-latex')
  const copy = element.cloneNode(true) as Element
  copy.querySelectorAll('annotation, annotation-xml').forEach(annotation => annotation.remove())
  return math(MathMLToLaTeX.convert(new XMLSerializer().serializeToString(copy)), element.getAttribute('display') === 'block')
}

/**
 * Elements that end a paragraph where they close (a Markdown paragraph break), those that end a line, and those whose own
 * text is not the document's.
 */
const paragraphElements = new Set(['p', 'div', 'blockquote', 'pre', 'section', 'article', 'figure', 'figcaption', 'hr', 'caption', 'ul', 'ol', 'dl'])
const lineElements = new Set(['li', 'dt', 'dd', 'br'])
const skippedElements = 'script, style, noscript, template'

/** Collapses an element's text: each line's runs of spaces to one, and at most one empty line between paragraphs. */
const tidy = (text: string) => text.split('\n').map(line => line.replace(/\s+/g, ' ').trim()).join('\n').replace(/\n{3,}/g, '\n\n').trim()

/**
 * The blocks of an HTML document: its headings `h1` to `h6`, and the text between them, without scripts and styles; its
 * tables as Markdown tables, its MathML as LaTeX, and each image as a note of its alt text.
 */
async function htmlBlocks(source: string, labels: SectionLabels): Promise<DocumentBlock[]> {
  const { body } = new DOMParser().parseFromString(source, 'text/html')
  body.querySelectorAll(skippedElements).forEach(element => element.remove())
  const blocks: DocumentBlock[] = []
  let text = ''
  /** The text of a table cell: its own text on one line, a nested table's cells among it. */
  const cellText = async (cell: Element) => {
    const saved = text
    text = ''
    await visit(cell)
    const own = tidy(text).replace(/\n/g, ' ')
    text = saved
    return own
  }
  const visit = async (node: Node): Promise<void> => {
    for (const child of node.childNodes) {
      if (child.nodeType === Node.TEXT_NODE) text += (child as Text).data.replace(/\s+/g, ' ')
      if (child.nodeType !== Node.ELEMENT_NODE) continue
      const element = child as Element
      const name = element.localName
      const heading = /^h([1-6])$/.exec(name)
      if (heading) {
        blocks.push({ text: tidy(text) }, { heading: tidy(element.textContent ?? '').replace(/\n/g, ' '), level: Number(heading[1]) })
        text = ''
      } else if (name === 'table') {
        const rows: string[][] = []
        for (const row of element.querySelectorAll(':scope > tr, :scope > * > tr')) {
          const cells: string[] = []
          for (const cell of row.querySelectorAll(':scope > td, :scope > th')) cells.push(await cellText(cell))
          rows.push(cells)
        }
        text += `\n\n${markdownTable(rows)}\n\n`
      } else if (name === 'math') {
        text += await mathmlText(element)
      } else if (name === 'img') {
        text += ` ${labels.image(element.getAttribute('alt')?.trim() ?? '')} `
      } else {
        await visit(element)
        if (paragraphElements.has(name)) text += '\n\n'
        else if (lineElements.has(name)) text += '\n'
      }
    }
  }
  await visit(body)
  blocks.push({ text: tidy(text) })
  return blocks.filter(block => 'level' in block ? block.heading : block.text)
}

/** Extracts only the archive entries a format needs. */
async function unzipEntries(data: ArrayBuffer, wanted: (name: string) => boolean) {
  const { unzipSync } = await import('fflate')
  return unzipSync(new Uint8Array(data), { filter: file => wanted(file.name) })
}

const decode = (bytes: Uint8Array) => new TextDecoder('utf-8').decode(bytes)
const xmlDocument = (bytes: Uint8Array | string) => {
  const document = new DOMParser().parseFromString(typeof bytes === 'string' ? bytes : decode(bytes), 'application/xml')
  if (document.getElementsByTagName('parsererror').length) throw new Error('The XML does not parse')
  return document
}
/** The elements named `localName` in namespace `namespace` under `root`, in document order. */
const elements = (root: Element | Document, namespace: string, localName: string) => [...root.getElementsByTagNameNS(namespace, localName)]
/** The first child element of `parent` named `localName` in `namespace`. */
const child = (parent: Element, namespace: string, localName: string) =>
  [...parent.children].find(element => element.namespaceURI === namespace && element.localName === localName)

const officeMath = 'http://schemas.openxmlformats.org/officeDocument/2006/math'
const wordprocessing = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'

/** An Office Math element (`m:oMath`, `m:oMathPara`) as LaTeX (dwml-ts). */
async function ommlLatex(element: Element) {
  const { ommlToLatex } = await import('dwml-ts')
  return ommlToLatex(new XMLSerializer().serializeToString(element))
}

/**
 * The blocks of a Word document, read by mammoth into HTML, with what mammoth does not read put in first: each equation
 * (Office Math, which mammoth drops) becomes a run of its LaTeX in `document.xml`, inline or displayed as Word shows it.
 * Images are noted by their alt text and never decoded.
 */
async function docxBlocks(data: ArrayBuffer, labels: SectionLabels): Promise<DocumentBlock[]> {
  const [{ unzipSync, zipSync }, mammoth] = await Promise.all([import('fflate'), import('mammoth')])
  const files = unzipSync(new Uint8Array(data))
  const main = files['word/document.xml']
  if (main) {
    const document = xmlDocument(main)
    const equations = [...elements(document, officeMath, 'oMathPara'),
      ...elements(document, officeMath, 'oMath').filter(element => element.parentElement?.namespaceURI !== officeMath)]
    for (const equation of equations) {
      const display = equation.localName === 'oMathPara'
      const run = document.createElementNS(wordprocessing, 'w:r')
      const text = run.appendChild(document.createElementNS(wordprocessing, 'w:t'))
      text.setAttribute('xml:space', 'preserve')
      text.textContent = math(await ommlLatex(equation), display)
      const inParagraph = equation.parentElement?.namespaceURI === wordprocessing && equation.parentElement.localName === 'p'
      const replacement = inParagraph ? run : document.createElementNS(wordprocessing, 'w:p')
      if (!inParagraph) replacement.appendChild(run)
      equation.replaceWith(replacement)
    }
    files['word/document.xml'] = new TextEncoder().encode(new XMLSerializer().serializeToString(document))
  }
  const arrayBuffer = zipSync(files).buffer as ArrayBuffer
  const { value } = await mammoth.convertToHtml({ arrayBuffer }, { convertImage: mammoth.images.imgElement(async () => ({ src: '' })) })
  return htmlBlocks(value, labels)
}

const odfNamespaces = {
  text: 'urn:oasis:names:tc:opendocument:xmlns:text:1.0',
  table: 'urn:oasis:names:tc:opendocument:xmlns:table:1.0',
  draw: 'urn:oasis:names:tc:opendocument:xmlns:drawing:1.0',
  svg: 'urn:oasis:names:tc:opendocument:xmlns:svg-compatible:1.0',
  xlink: 'http://www.w3.org/1999/xlink',
  mathml: 'http://www.w3.org/1998/Math/MathML',
}

/**
 * The blocks of an OpenDocument text: its headings (`text:h`, at their outline level), paragraphs and lists in order, its
 * tables as Markdown tables, its formulas (embedded objects of MathML) as LaTeX, and each image as a note of its title.
 */
async function odtBlocks(data: ArrayBuffer, labels: SectionLabels): Promise<DocumentBlock[]> {
  const files = await unzipEntries(data, name => name === 'content.xml' || /\/content\.xml$/.test(name))
  const content = files['content.xml']
  if (!content) return []
  const { text: textNs, table: tableNs, draw, svg, xlink, mathml } = odfNamespaces
  const blocks: DocumentBlock[] = []
  /** A paragraph's text: its runs, spaces, tabs and line breaks, with frames read as formulas or images. */
  const inline = async (node: Node): Promise<string> => {
    let text = ''
    for (const part of node.childNodes) {
      if (part.nodeType === Node.TEXT_NODE) text += (part as Text).data
      if (part.nodeType !== Node.ELEMENT_NODE) continue
      const element = part as Element
      if (element.namespaceURI === textNs && element.localName === 's') text += ' '.repeat(Number(element.getAttributeNS(textNs, 'c') ?? 1))
      else if (element.namespaceURI === textNs && element.localName === 'tab') text += '\t'
      else if (element.namespaceURI === textNs && element.localName === 'line-break') text += '\n'
      else if (element.namespaceURI === textNs && ['note', 'annotation'].includes(element.localName)) continue
      else if (element.namespaceURI === draw && element.localName === 'frame') text += await frame(element)
      else text += await inline(element)
    }
    return text
  }
  const frame = async (element: Element) => {
    const object = child(element, draw, 'object')
    const href = object?.getAttributeNS(xlink, 'href')?.replace(/^\.\//, '')
    const formula = href ? files[`${href}/content.xml`] : undefined
    const root = formula && xmlDocument(formula).documentElement
    if (root?.namespaceURI === mathml) return mathmlText(root)
    if (!child(element, draw, 'image')) return inline(element)
    return ` ${labels.image([child(element, svg, 'title'), child(element, svg, 'desc')].map(note => note?.textContent?.trim()).find(Boolean) ?? '')} `
  }
  const cellText = async (cell: Element) => (await Promise.all([...cell.children].map(async part => (await inline(part)).trim()))).filter(Boolean).join(' ')
  const visit = async (parent: Element): Promise<void> => {
    for (const element of parent.children) {
      if (element.namespaceURI === textNs && element.localName === 'h') {
        blocks.push({ heading: (await inline(element)).replace(/\s+/g, ' ').trim(), level: Number(element.getAttributeNS(textNs, 'outline-level') ?? 1) })
      } else if (element.namespaceURI === textNs && element.localName === 'p') {
        blocks.push({ text: (await inline(element)).trim() })
      } else if (element.namespaceURI === tableNs && element.localName === 'table') {
        const rows: string[][] = []
        for (const row of elements(element, tableNs, 'table-row')) {
          rows.push(await Promise.all(elements(row, tableNs, 'table-cell').map(cellText)))
        }
        blocks.push({ text: markdownTable(rows) })
      } else {
        await visit(element)
      }
    }
  }
  await visit(xmlDocument(content).documentElement)
  return blocks.filter(block => 'level' in block ? block.heading : block.text)
}

/** The path of `target` in an archive, as a part in `folder` names it: from there, or from the root when it begins with a slash. */
function archivePath(folder: string, target: string) {
  const path: string[] = []
  for (const segment of (target.startsWith('/') ? target.slice(1) : folder + target).split('/')) {
    if (segment === '..') path.pop()
    else if (segment && segment !== '.') path.push(segment)
  }
  return path.join('/')
}

const voidElements = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr'])
/** XHTML as HTML writes it: an element that is empty is closed, where HTML would read on inside it (`<title/>`). */
const asHtml = (xhtml: string) => xhtml.replace(/<([a-z][\w:.-]*)((?:"[^"]*"|'[^']*'|[^'"<>])*?)\s*\/>/gi, (tag, name: string, attributes: string) =>
  voidElements.has(name.toLowerCase()) ? tag : `<${name}${attributes}></${name}>`)

/**
 * The blocks of an EPUB book: each chapter of its spine in reading order, read as HTML. A chapter that is not in the file
 * makes it one that does not parse, rather than a book with a chapter missing.
 */
async function epubBlocks(data: ArrayBuffer, labels: SectionLabels): Promise<DocumentBlock[]> {
  const files = await unzipEntries(data, name => name === 'META-INF/container.xml' || /\.(opf|x?html?|xml)$/i.test(name))
  const container = files['META-INF/container.xml']
  const opfPath = container && xmlDocument(container).getElementsByTagNameNS('*', 'rootfile')[0]?.getAttribute('full-path')
  const opf = opfPath ? files[opfPath] : undefined
  if (!opfPath || !opf) return []
  const book = xmlDocument(opf)
  const base = opfPath.slice(0, opfPath.lastIndexOf('/') + 1)
  const manifest = new Map([...book.getElementsByTagNameNS('*', 'item')].map(item => [item.getAttribute('id'), { href: item.getAttribute('href') ?? '', type: item.getAttribute('media-type') }]))
  const blocks: DocumentBlock[] = []
  for (const reference of book.getElementsByTagNameNS('*', 'itemref')) {
    const item = manifest.get(reference.getAttribute('idref'))
    // A page that is a picture has no text.
    if (item?.type?.startsWith('image/')) continue
    const chapter = item && files[archivePath(base, decodeURIComponent(item.href.split('#')[0]!))]
    if (!chapter) throw new Error('A chapter of the book is missing')
    blocks.push(...await htmlBlocks(asHtml(decode(chapter)), labels))
  }
  return blocks
}

const presentation = {
  p: 'http://schemas.openxmlformats.org/presentationml/2006/main',
  a: 'http://schemas.openxmlformats.org/drawingml/2006/main',
  r: 'http://schemas.openxmlformats.org/officeDocument/2006/relationships',
  relationships: 'http://schemas.openxmlformats.org/package/2006/relationships',
  compatibility: 'http://schemas.openxmlformats.org/markup-compatibility/2006',
}

/** The targets of a part's relationships (`_rels/…rels`) by id and by type, resolved against the part's folder. */
function relationships(files: Record<string, Uint8Array>, part: string) {
  const folder = part.slice(0, part.lastIndexOf('/') + 1)
  const rels = files[`${folder}_rels/${part.slice(folder.length)}.rels`]
  return (rels ? elements(xmlDocument(rels), presentation.relationships, 'Relationship') : []).map(relationship => ({
    id: relationship.getAttribute('Id'), type: relationship.getAttribute('Type') ?? '', target: archivePath(folder, relationship.getAttribute('Target') ?? ''),
  }))
}

/**
 * The text of a slide's or notes page's shapes in order (`p:spTree`, groups within it): each shape's paragraphs (equations
 * as LaTeX), each table as a Markdown table, and each picture as a note of its alt text. `keep` chooses the shapes read
 * (a notes page keeps only its notes, not its slide image or number).
 */
async function shapesText(tree: Element, labels: SectionLabels, keep: (shape: Element) => boolean = () => true): Promise<string[]> {
  const { p, a, compatibility } = presentation
  const parts: string[] = []
  const paragraph = async (node: Element): Promise<string> => {
    let text = ''
    for (const part of node.children) {
      if (part.namespaceURI === a && part.localName === 't') text += part.textContent ?? ''
      else if (part.namespaceURI === a && part.localName === 'br') text += '\n'
      else if (part.namespaceURI === officeMath && ['oMath', 'oMathPara'].includes(part.localName)) text += math(await ommlLatex(part), part.localName === 'oMathPara')
      else if (part.namespaceURI === compatibility && part.localName === 'AlternateContent') text += part.firstElementChild ? await paragraph(part.firstElementChild) : ''
      else if (!(part.namespaceURI === a && part.localName.endsWith('Pr'))) text += await paragraph(part)
    }
    return text
  }
  const paragraphs = async (body: Element) => (await Promise.all(elements(body, a, 'p').map(paragraph))).map(text => text.trim()).filter(Boolean).join('\n')
  const visit = async (parent: Element): Promise<void> => {
    for (const shape of parent.children) {
      if (shape.namespaceURI === compatibility && shape.localName === 'AlternateContent') {
        const choice = shape.firstElementChild
        if (choice) await visit(choice)
      } else if (shape.namespaceURI === p && shape.localName === 'grpSp') {
        await visit(shape)
      } else if (shape.namespaceURI === p && shape.localName === 'sp' && keep(shape)) {
        const body = child(shape, p, 'txBody')
        if (body) parts.push(await paragraphs(body))
      } else if (shape.namespaceURI === p && shape.localName === 'graphicFrame') {
        const table = elements(shape, a, 'tbl')[0]
        if (table) parts.push(markdownTable(await Promise.all(elements(table, a, 'tr').map(row => Promise.all(elements(row, a, 'tc').map(paragraphs))))))
      } else if (shape.namespaceURI === p && shape.localName === 'pic') {
        const properties = elements(shape, p, 'cNvPr')[0]
        parts.push(labels.image((properties?.getAttribute('descr') || properties?.getAttribute('title') || '').trim()))
      }
    }
  }
  await visit(tree)
  return parts.filter(Boolean)
}

/** Whether a notes page's shape holds the speaker's notes (its body placeholder), not the slide image or number. */
const notesShape = (shape: Element) => elements(shape, presentation.p, 'ph').some(placeholder => placeholder.getAttribute('type') === 'body')

/**
 * A presentation's slides in the deck's order (`p:sldIdLst` in `presentation.xml` and its relationships), each a section
 * named by its number in the deck and on that `page` (the slide a viewer shows), with its speaker notes after its text.
 * Hidden slides are kept, named as hidden.
 */
async function slideSections(data: ArrayBuffer, labels: SectionLabels): Promise<ReadSection[]> {
  const files = await unzipEntries(data, name => name.startsWith('ppt/') && /\.(xml|rels)$/.test(name))
  const { p, r } = presentation
  const deck = files['ppt/presentation.xml']
  if (!deck) return []
  const targets = new Map(relationships(files, 'ppt/presentation.xml').map(({ id, target }) => [id, target]))
  const sections: ReadSection[] = []
  for (const [index, slideId] of elements(xmlDocument(deck), p, 'sldId').entries()) {
    const part = targets.get(slideId.getAttributeNS(r, 'id'))
    const slideXml = part ? files[part] : undefined
    if (!part || !slideXml) continue
    const slide = xmlDocument(slideXml)
    const tree = elements(slide, p, 'spTree')[0]
    const notesPart = relationships(files, part).find(({ type }) => type.endsWith('/notesSlide'))?.target
    const notesXml = notesPart ? files[notesPart] : undefined
    const notesTree = notesXml && elements(xmlDocument(notesXml), p, 'spTree')[0]
    const notes = notesTree ? (await shapesText(notesTree, labels, notesShape)).join('\n\n') : ''
    const text = [...tree ? await shapesText(tree, labels) : [], ...notes ? [`${labels.notes}\n${notes}`] : []].join('\n\n')
    const hidden = ['0', 'false'].includes(slide.documentElement.getAttribute('show') ?? '')
    sections.push({ locator: hidden ? labels.hiddenSlide(index + 1) : labels.slide(index + 1), text, format: 'markdown', page: index + 1 })
  }
  return sections
}

/**
 * A workbook's sheets in order (a CSV file is one sheet), each sheet's rows in ranges of about a section's size as Markdown
 * tables under the sheet's first row, its header, repeated in each; named by the sheet (in a workbook) and the range of
 * row numbers as the sheet numbers them.
 */
async function sheetSections(data: ArrayBuffer | string, labels: SectionLabels, named: boolean): Promise<ReadSection[]> {
  const XLSX = await import('xlsx')
  // A CSV file's text is read as it is, its values never parsed as numbers or dates.
  const workbook = typeof data === 'string' ? XLSX.read(data, { type: 'string', raw: true }) : XLSX.read(new Uint8Array(data), { type: 'array' })
  return workbook.SheetNames.flatMap(name => {
    const sheet = workbook.Sheets[name]!
    const top = sheet['!ref'] ? XLSX.utils.decode_range(sheet['!ref']).s.r + 1 : 1
    const rows = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, raw: false, blankrows: true, defval: '' })
      .map((cells, index) => ({ cells: cells.map(cell => String(cell ?? '')), number: top + index }))
      .filter(row => row.cells.some(cell => cell.trim()))
    const [header, ...body] = rows
    if (!header) return []
    const width = Math.max(...rows.map(row => row.cells.length))
    const head = tableHead(header.cells, width)
    const units: DocumentUnit[] = body.map(row => ({ text: tableRow(row.cells, width), first: row.number, last: row.number }))
    if (!units.length) return [{ locator: named ? name : '', text: head, format: 'markdown' }]
    return sizedSections(units, (from, to) => named ? `${name} › ${labels.rows(from, to)}` : labels.rows(from, to), '\n', 'markdown', head)
  })
}

/** The records of JSON: an array's items, or an object's members, each as indented JSON; undefined when it does not parse. */
function jsonRecords(source: string): DocumentUnit[] | undefined {
  let value: unknown
  try {
    value = JSON.parse(source)
  } catch {
    return undefined
  }
  const records = Array.isArray(value) ? value.map(item => JSON.stringify(item, null, 2))
    : value && typeof value === 'object' ? Object.entries(value).map(([key, item]) => `${JSON.stringify(key)}: ${JSON.stringify(item, null, 2)}`)
    : [JSON.stringify(value, null, 2)]
  return records.map((text, index) => ({ text, first: index + 1, last: index + 1 }))
}

/** The records of XML: its root's child elements, each as its own XML; undefined when it does not parse. */
function xmlRecords(source: string): DocumentUnit[] | undefined {
  let root: Element
  try {
    root = xmlDocument(source).documentElement
  } catch {
    return undefined
  }
  const serializer = new XMLSerializer()
  const records = [...root.children].map(element => serializer.serializeToString(element))
  return (records.length ? records : [serializer.serializeToString(root)]).map((text, index) => ({ text, first: index + 1, last: index + 1 }))
}
