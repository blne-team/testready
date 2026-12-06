import { onScopeDispose } from 'vue'
import type { PDFDocumentLoadingTask } from 'pdfjs-dist'
import type { CanvasItem } from '@testready/shared'
import { imageSides } from '@/ui/image'

export type SlideLocation = NonNullable<CanvasItem['document']> & { page: number }

const cachedDecks = 2
const cachedPages = 8
const slidePdfRangeBytes = 1024 * 1024

type Deck = { task: Promise<PDFDocumentLoadingTask>; users: number }
type Page = { deck: Deck; image: Promise<HTMLCanvasElement> }

/** A board owns its PDF requests and a bounded, in-memory cache of rendered pages. */
export function useSlideDecks() {
  const decks = new Map<string, Deck>()
  const pages = new Map<string, Page>()

  function close(url: string, deck: Deck) {
    decks.delete(url)
    for (const [key, page] of pages) {
      if (page.deck === deck) pages.delete(key)
    }
    void deck.task.then(task => task.destroy()).catch(() => {})
  }

  onScopeDispose(() => {
    for (const [url, deck] of decks) close(url, deck)
  })

  function acquire(url: string) {
    const deck = decks.get(url) ?? {
      task: import('@/ui/pdfText').then(({ openPdf }) => openPdf({ url, disableStream: true, disableAutoFetch: true, rangeChunkSize: slidePdfRangeBytes })),
      users: 0,
    }
    decks.delete(url)
    decks.set(url, deck)
    deck.users++
    const pdf = deck.task.then(task => task.promise).catch((error: unknown) => {
      if (decks.get(url) === deck) close(url, deck)
      throw error
    })
    return {
      pdf,
      render(number: number) {
        const key = `${url}#${number}`
        const page: Page = pages.get(key) ?? { deck, image: renderPage().catch((error: unknown) => {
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
        deck.users--
        const idle = [...decks].filter(([, candidate]) => !candidate.users)
        for (const [url, candidate] of idle.slice(0, Math.max(0, idle.length - cachedDecks))) close(url, candidate)
      },
    }
  }

  return acquire
}
