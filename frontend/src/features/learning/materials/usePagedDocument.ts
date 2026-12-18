import { ref, shallowRef, watch, type Ref } from 'vue'
import type { PagedView } from '@testready/shared'
import { localeDirection } from '@/i18n/messages'
import { useI18nStore } from '@/i18n/store'
import type { DocumentPage, usePagedDocuments } from './paged-documents'

/**
 * One viewer's paged original: the document it opens while `source` names one (a URL and its view), how many pages it
 * has, and the page `page` drawn; a page past its last is clamped (`go`). A failure shows until `retry` opens it again.
 */
export function usePagedDocument(acquire: ReturnType<typeof usePagedDocuments>, source: () => { url: string; view: PagedView } | undefined,
  page: () => number, go: (page: number) => void) {
  const pages = ref(0)
  const drawn = shallowRef<DocumentPage>()
  const failed = ref(false)
  const attempt = ref(0)
  const opened = shallowRef<ReturnType<typeof acquire>>()

  watch(() => [source()?.url, source()?.view, attempt.value] as const, ([url, view], _, cleanup) => {
    opened.value = undefined
    pages.value = 0
    if (!url || !view) return
    const acquired = acquire(url, view)
    opened.value = acquired
    cleanup(acquired.release)
  }, { immediate: true })

  watch([opened, page], async ([current, number], _, cleanup) => {
    let active = true
    cleanup(() => { active = false })
    drawn.value = undefined
    failed.value = false
    if (!current) return
    try {
      const count = await current.pages
      if (!active) return
      pages.value = count
      if (number > count) {
        go(count)
        return
      }
      const rendered = await current.render(number)
      if (active) drawn.value = rendered
    } catch {
      if (active) failed.value = true
    }
  }, { immediate: true })

  return { pages, drawn, failed, retry: () => { attempt.value++ } }
}

/** Turning pages from 1 to `pages`: by a step, or by the arrow keys in the reading direction of the interface. */
export function usePager(pages: Ref<number> | (() => number), page: () => number, go: (page: number) => void) {
  const i18n = useI18nStore()
  const count = () => typeof pages === 'function' ? pages() : pages.value
  function turn(delta: number) {
    const next = page() + delta
    if (next >= 1 && next <= count()) go(next)
  }
  function keydown(event: KeyboardEvent) {
    if (!['ArrowLeft', 'ArrowRight'].includes(event.key)) return
    event.preventDefault()
    event.stopPropagation()
    turn((event.key === 'ArrowLeft' ? -1 : 1) * (localeDirection(i18n.locale) === 'rtl' ? -1 : 1))
  }
  return { turn, keydown }
}
