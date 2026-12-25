import { reducedMotion } from '../motion'

/**
 * The nearest part of a lesson page around `element` that scrolls its own content now: one marked `data-scrolls` (a flow
 * region or an object's box on a 16:10 page, the phone's column of a page) whose content outgrows it.
 */
function scrollingAround(element: Element | null) {
  let port = element?.closest<HTMLElement>('[data-scrolls]')
  while (port && port.scrollHeight <= port.clientHeight) port = port.parentElement?.closest<HTMLElement>('[data-scrolls]')
  return port ?? undefined
}

/**
 * Scrolls the part of a lesson page around `element` that scrolls its own content just enough to show it whole, or, when
 * it is taller than that part, its `edge`: its start (what a step adds) or its end (what an answer adds at a question's
 * foot). The board and the rest of the page stay still.
 */
export function revealOnPage(element: Element, edge: 'start' | 'end' = 'start') {
  const port = scrollingAround(element.parentElement)
  if (!port) return
  const view = port.getBoundingClientRect()
  const rect = element.getBoundingClientRect()
  // Rectangles are on screen, under the board's zoom; scrolling is in the page's own pixels.
  const scale = port.clientHeight / view.height
  const above = view.top - rect.top
  const below = rect.bottom - view.bottom
  const offset = rect.height > view.height ? edge === 'start' ? -above : below : above > 0 ? -above : below > 0 ? below : 0
  if (!offset) return
  port.scrollBy({ top: offset * scale, behavior: reducedMotion.value ? 'auto' : 'smooth' })
}

/** Whether a wheel turned over the board scrolls a part of a page that scrolls its own content, rather than the board. */
export function wheelScrollsPage(event: WheelEvent) {
  if (event.ctrlKey || event.metaKey) return false
  const port = scrollingAround(event.target as Element | null)
  if (!port) return false
  return event.deltaY < 0 ? port.scrollTop > 0 : port.scrollTop + port.clientHeight < port.scrollHeight
}
