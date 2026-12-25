import * as pdfjsLib from 'pdfjs-dist'
import type { TextItem } from 'pdfjs-dist/types/src/display/api'
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import type { TextRecognizer } from './ocr'

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl

// PDFs produced by macOS Quartz often map Han characters to Kangxi radical or CJK compatibility code points (⼈⼤⽹).
// They look identical but break search matching, so NFKC folds them back to the standard characters.
function normalizeCompatChars(s: string): string {
  return s.replace(/[\u2E80-\u2EFF\u2F00-\u2FDF\uF900-\uFAFF]/g, (ch) => ch.normalize('NFKC'))
}

/** A gap between two lines' baselines larger than this many times the taller line's height ends a paragraph. */
const paragraphGap = 1.6
/** Scanned pages are drawn for text recognition at this resolution, which Tesseract reads best. */
const recognitionDpi = 300
/** The most pixels a page is drawn with for recognition, inside every browser's canvas limit. */
const recognitionPixels = 4096 * 4096

/**
 * A page's text from its text items as pdf.js reads them: runs joined as the page sets them, each line ending where the
 * PDF ends it (`hasEOL`), and a paragraph where the next line starts further down than lines are spaced (or back up, at a
 * new column).
 */
function pageText(items: Pick<TextItem, 'str' | 'hasEOL' | 'transform' | 'height'>[]): string {
  const lines: { text: string; y?: number; height: number }[] = []
  let line: { text: string; y?: number; height: number } = { text: '', height: 0 }
  for (const item of items) {
    if (line.y === undefined && item.str.trim()) line.y = item.transform[5]
    line.text += item.str
    line.height = Math.max(line.height, item.height)
    if (item.hasEOL) {
      lines.push(line)
      line = { text: '', height: 0 }
    }
  }
  lines.push(line)
  let text = ''
  let previous: (typeof lines)[number] | undefined
  for (const current of lines) {
    const tidy = current.text.replace(/\s+/g, ' ').trim()
    if (!tidy) continue
    if (previous) {
      const gap = previous.y! - current.y!
      text += gap < 0 || gap > paragraphGap * Math.max(previous.height, current.height) ? '\n\n' : '\n'
    }
    text += tidy
    previous = current
  }
  return normalizeCompatChars(text)
}

// page.getTextContent() iterates a ReadableStream with for await, which Safari does not support,
// so read the text stream with a reader instead.
async function textItems(page: pdfjsLib.PDFPageProxy): Promise<TextItem[]> {
  const reader = page.streamTextContent().getReader()
  const items: TextItem[] = []
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      for (const item of value?.items ?? []) if ('str' in item) items.push(item)
    }
  } finally {
    reader.releaseLock()
  }
  return items
}

/**
 * A page drawn on a canvas at `scale` (1 is its size in PDF points), in whole pixels rounded down, so a page drawn within a
 * pixel limit stays within it (and a scale's floating-point excess adds no blank row).
 */
export async function drawnPage(page: pdfjsLib.PDFPageProxy, scale: number) {
  const viewport = page.getViewport({ scale })
  const canvas = document.createElement('canvas')
  canvas.width = Math.floor(viewport.width)
  canvas.height = Math.floor(viewport.height)
  await page.render({ canvas, viewport }).promise
  return canvas
}

/** The scale that draws a page with `side` pixels on its longest side. */
export function sideScale(page: pdfjsLib.PDFPageProxy, side: number) {
  const { width, height } = page.getViewport({ scale: 1 })
  return side / Math.max(width, height)
}

/** A page drawn on a canvas at `recognitionDpi`, or smaller when that passes `recognitionPixels`. */
function pageImage(page: pdfjsLib.PDFPageProxy) {
  const { width, height } = page.getViewport({ scale: 1 })
  return drawnPage(page, Math.min(recognitionDpi / 72, Math.sqrt(recognitionPixels / (width * height))))
}

export const openPdf = pdfjsLib.getDocument

/**
 * A PDF's pages as slides, read one at a time: each drawn at `side` pixels on its longest side as a PNG, with the text of
 * its text layer (empty for a scanned page).
 */
export async function* pdfSlides(file: Blob, side: number, signal: AbortSignal) {
  const loadingTask = openPdf({ data: await file.arrayBuffer() })
  try {
    const pdf = await loadingTask.promise
    for (let number = 1; number <= pdf.numPages; number++) {
      signal.throwIfAborted()
      const page = await pdf.getPage(number)
      try {
        const canvas = await drawnPage(page, sideScale(page, side))
        const image = await new Promise<Blob>((resolve, reject) =>
          canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('The slide could not be drawn')), 'image/png'))
        canvas.width = canvas.height = 0
        yield { number, count: pdf.numPages, image, text: pageText(await textItems(page)) }
      } finally {
        page.cleanup()
      }
    }
  } finally {
    await loadingTask.destroy()
  }
}

/** Text recognition for a PDF's pages without text: offered once for all of them, and started only when accepted. */
export interface PageRecognition {
  /** Asked once when a PDF has `pages` pages without text: whether to recognize their text on this device. */
  offerRecognition: (pages: number) => Promise<boolean>
  /** Starts text recognition in the site's content language. */
  recognizer: () => Promise<TextRecognizer>
  /** Hears each page read, `page` of `pages`; a scan's again as its text is `recognized`. */
  onPage?: (page: number, pages: number, recognized: boolean) => void
}

/**
 * The text of a PDF's pages, each with its number: the text layer of each page, and when some pages have none (a scan),
 * their text recognized on the device if the person accepts (`PageRecognition`); a page with no text
 * either way is left out.
 */
export async function extractPdfPages(file: File, reading: PageRecognition, signal: AbortSignal) {
  const arrayBuffer = await file.arrayBuffer()
  signal.throwIfAborted()
  const loadingTask = openPdf({ data: arrayBuffer })
  try {
    const pdf = await loadingTask.promise
    return await documentPages(pdf.numPages, async number => pageText(await textItems(await pdf.getPage(number))),
      async number => pageImage(await pdf.getPage(number)), reading, signal)
  } finally {
    await loadingTask.destroy()
  }
}

/**
 * The text of `count` pages read by `text`, those without any recognized from their `image` when the person accepts:
 * asked once, for all of them, and the recognizer started only then, and stopped when the pages are read.
 */
async function documentPages(count: number, text: (page: number) => Promise<string>, image: (page: number) => Promise<HTMLCanvasElement>,
  { offerRecognition, recognizer, onPage }: PageRecognition, signal: AbortSignal) {
  const pages: { number: number; text: string }[] = []
  const scanned: number[] = []
  for (let number = 1; number <= count; number++) {
    signal.throwIfAborted()
    const read = await text(number)
    if (read) pages.push({ number, text: read })
    else scanned.push(number)
    onPage?.(number, count, false)
  }
  if (!scanned.length || !await offerRecognition(scanned.length)) return pages
  signal.throwIfAborted()
  const recognition = await recognizer()
  try {
    for (const [index, number] of scanned.entries()) {
      signal.throwIfAborted()
      const canvas = await image(number)
      const read = (await recognition.recognize(canvas)).replace(/[^\S\n]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim()
      canvas.width = canvas.height = 0
      if (read) pages.push({ number, text: read })
      onPage?.(index + 1, scanned.length, true)
    }
  } finally {
    await recognition.terminate()
  }
  return pages.sort((a, b) => a.number - b.number)
}
