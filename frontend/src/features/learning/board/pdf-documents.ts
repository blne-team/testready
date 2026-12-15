import { onScopeDispose } from 'vue'
import type { PDFDocumentLoadingTask } from 'pdfjs-dist'
import { mebibyte } from '@testready/shared'
import { imageSides } from '@/ui/image'

const cachedDocuments = 2
const cachedPages = 8
const pdfRangeBytes = mebibyte

type OpenDocument = { task: Promise<PDFDocumentLoadingTask>; users: number }
type Page = { pdf: OpenDocument; image: Promise<HTMLCanvasElement> }

/** A board owns its PDF requests and a bounded, in-memory cache of rendered pages. */
export function usePdfDocuments() {
  const documents = new Map<string, OpenDocument>()
  const pages = new Map<string, Page>()

  function close(url: string, opened: OpenDocument) {
    documents.delete(url)
    for (const [key, page] of pages) {
      if (page.pdf === opened) pages.delete(key)
    }
    void opened.task.then(task => task.destroy()).catch(() => {})
  }

  onScopeDispose(() => {
    for (const [url, opened] of documents) close(url, opened)
  })

  function acquire(url: string) {
    const opened = documents.get(url) ?? {
      task: import('@/ui/pdfText').then(({ openPdf }) => openPdf({ url, disableStream: true, disableAutoFetch: true, rangeChunkSize: pdfRangeBytes })),
      users: 0,
    }
    documents.delete(url)
    documents.set(url, opened)
    opened.users++
    const pdf = opened.task.then(task => task.promise).catch((error: unknown) => {
      if (documents.get(url) === opened) close(url, opened)
      throw error
    })
    return {
      pdf,
      render(number: number) {
        const key = `${url}#${number}`
        const page: Page = pages.get(key) ?? { pdf: opened, image: renderPage().catch((error: unknown) => {
          if (pages.get(key) === page) pages.delete(key)
          throw error
        }) }
        pages.delete(key)
        pages.set(key, page)
        if (pages.size > cachedPages) pages.delete(pages.keys().next().value!)
        return page.image

        async function renderPage() {
          const page = await (await pdf).getPage(number)
          try {
            const natural = page.getViewport({ scale: 1 })
            const viewport = page.getViewport({ scale: imageSides.full / Math.max(natural.width, natural.height) })
            const canvas = document.createElement('canvas')
            canvas.width = Math.ceil(viewport.width)
            canvas.height = Math.ceil(viewport.height)
            await page.render({ canvas, viewport }).promise
            return canvas
          } finally {
            page.cleanup()
          }
        }
      },
      release() {
        opened.users--
        const idle = [...documents].filter(([, candidate]) => !candidate.users)
        for (const [url, candidate] of idle.slice(0, Math.max(0, idle.length - cachedDocuments))) close(url, candidate)
      },
    }
  }

  return acquire
}
