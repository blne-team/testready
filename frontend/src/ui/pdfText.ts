import * as pdfjsLib from 'pdfjs-dist'
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl

// PDFs produced by macOS Quartz often map Han characters to Kangxi radical or CJK compatibility code points (⼈⼤⽹).
// They look identical but break search matching, so NFKC folds them back to the standard characters.
function normalizeCompatChars(s: string): string {
  return s.replace(/[\u2E80-\u2EFF\u2F00-\u2FDF\uF900-\uFAFF]/g, (ch) => ch.normalize('NFKC'))
}

// page.getTextContent() iterates a ReadableStream with for await, which Safari does not support,
// so read the text stream with a reader instead.
export async function getPageText(page: pdfjsLib.PDFPageProxy): Promise<string> {
  const stream = page.streamTextContent()
  const reader = stream.getReader()
  const items: any[] = []
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      if (value?.items?.length) items.push(...value.items)
    }
  } finally {
    reader.releaseLock()
  }
  return normalizeCompatChars(
    items
      .map((item: any) => item.str)
      .join(' ')
      .replace(/\s+/g, ' ')
      .trim()
  )
}

export const openPdf = pdfjsLib.getDocument

export async function extractPdfPages(file: File, signal?: AbortSignal) {
  const arrayBuffer = await file.arrayBuffer()
  signal?.throwIfAborted()
  const loadingTask = openPdf({ data: arrayBuffer })

  const pages: { number: number; text: string }[] = []

  try {
    const pdf = await loadingTask.promise
    for (let i = 1; i <= pdf.numPages; i++) {
      signal?.throwIfAborted()
      const page = await pdf.getPage(i)
      const pageText = await getPageText(page)
      if (pageText) pages.push({ number: i, text: pageText })
    }
    return { pages, pageCount: pdf.numPages }
  } finally {
    await loadingTask.destroy()
  }
}

export async function extractPdfText(file: File): Promise<string> {
  return (await extractPdfPages(file)).pages.map(page => page.text).join('\n\n')
}
