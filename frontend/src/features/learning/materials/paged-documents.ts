import { onScopeDispose } from 'vue'
import type { PDFDocumentLoadingTask } from 'pdfjs-dist'
import { mebibyte, type PagedView } from '@testready/shared'
import { storedFile } from '@/app/requests/http'
import { imageSides } from '@/ui/documents/image'
import type { Slide } from '@/ui/documents/slides'

const cachedDocuments = 2
const cachedPages = 8
const pdfRangeBytes = mebibyte

/** A page of a paged original as a viewer shows it: a PDF's page drawn on a canvas, or a presentation's slide. */
export type DocumentPage = { kind: 'canvas'; canvas: HTMLCanvasElement } | ({ kind: 'slide' } & Slide)

/** An open original: how many pages it has, each page drawn when asked, and how it is closed (what it still reads stops). */
interface Opened {
  pages: Promise<number>
  page: (number: number) => Promise<DocumentPage>
  close: () => void
}
type OpenDocument = { opened: Opened; users: number }
type Page = { document: OpenDocument; drawn: Promise<DocumentPage> }

/** A PDF read in ranges as its pages are needed, each page drawn at the size the app renders images. */
function openPdf(url: string): Opened {
  const pdfText = import('@/ui/documents/pdfText')
  const task = pdfText.then(({ openPdf }) => openPdf({ url, disableStream: true, disableAutoFetch: true, rangeChunkSize: pdfRangeBytes }))
  const pdf = task.then(loading => loading.promise)
  return {
    pages: pdf.then(document => document.numPages),
    async page(number) {
      const [{ drawnPage, sideScale }, page] = await Promise.all([pdfText, pdf.then(document => document.getPage(number))])
      try {
        return { kind: 'canvas', canvas: await drawnPage(page, sideScale(page, imageSides.full)) }
      } finally {
        page.cleanup()
      }
    },
    close: () => void task.then((loading: PDFDocumentLoadingTask) => loading.destroy()).catch(() => {}),
  }
}

/** A presentation read whole and drawn once, slide by slide (`presentationSlides`); closing it stops its reading. */
function openSlides(url: string): Opened {
  const reading = new AbortController()
  const slides = Promise.all([import('@/ui/documents/slides'), storedFile(url, reading.signal).then(response => response.arrayBuffer())])
    .then(([{ presentationSlides }, data]) => presentationSlides(data))
  return {
    pages: slides.then(drawn => drawn.length),
    async page(number) {
      const slide = (await slides)[number - 1]
      if (!slide) throw new RangeError(`No slide ${number}`)
      return { kind: 'slide', ...slide }
    },
    close: () => reading.abort(),
  }
}

const openers: Record<PagedView, (url: string) => Opened> = { pdf: openPdf, slides: openSlides }

/**
 * A view's paged originals (on a board, or on a material's page): the documents it opens and a bounded, in-memory cache of
 * drawn pages. `acquire` opens the original at `url` of its view, shared by every viewer of it until each releases it.
 */
export function usePagedDocuments() {
  const documents = new Map<string, OpenDocument>()
  const pages = new Map<string, Page>()

  function close(url: string, document: OpenDocument) {
    documents.delete(url)
    for (const [key, page] of pages) {
      if (page.document === document) pages.delete(key)
    }
    document.opened.close()
  }

  onScopeDispose(() => {
    for (const [url, document] of documents) close(url, document)
  })

  function acquire(url: string, view: PagedView) {
    const document = documents.get(url) ?? { opened: openers[view](url), users: 0 }
    documents.delete(url)
    documents.set(url, document)
    document.users++
    const count = document.opened.pages.catch((error: unknown) => {
      if (documents.get(url) === document) close(url, document)
      throw error
    })
    return {
      pages: count,
      render(number: number) {
        const key = `${url}#${number}`
        const page: Page = pages.get(key) ?? { document, drawn: document.opened.page(number).catch((error: unknown) => {
          if (pages.get(key) === page) pages.delete(key)
          throw error
        }) }
        pages.delete(key)
        pages.set(key, page)
        if (pages.size > cachedPages) pages.delete(pages.keys().next().value!)
        return page.drawn
      },
      release() {
        document.users--
        const idle = [...documents].filter(([, candidate]) => !candidate.users)
        for (const [url, candidate] of idle.slice(0, Math.max(0, idle.length - cachedDocuments))) close(url, candidate)
      },
    }
  }

  return acquire
}
