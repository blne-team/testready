import { nextTick, onMounted, watch, type Ref, type WatchSource } from 'vue'
import { useResizeObserver } from '@vueuse/core'

/**
 * A board item's words start at their normal size (`body`, or `label` for a label) and shrink to fit its box, down to a
 * still readable size (`min`), in pixels. A note keeps `notePadding` around its words.
 */
export const itemText = { body: 16, label: 15, min: 10, notePadding: 12 } as const

/** Whether an element's content fits inside it, within a pixel of rounding. */
const fits = (element: HTMLElement) => element.scrollHeight <= element.clientHeight + 1 && element.scrollWidth <= element.clientWidth + 1

/** The CSS property that carries a fitted item's type size, set on the item's root and read by its words. */
const fittedSizeProperty = '--fitted-size'

/**
 * Fits an item's words to its box by measuring them as the board renders them (Markdown with its line height, margins,
 * formulas): the largest whole size from `start` down to `itemText.min` at which `box` does not overflow, set as
 * `fittedSizeProperty` on `host`, the one place it is kept. It is measured again whenever `sources` (the words, the box's
 * size) change or the box resizes; an item without fitted words (`start` gives none) is neither measured nor observed.
 */
export function useFittedText(host: Readonly<Ref<HTMLElement | null | undefined>>, box: () => HTMLElement | null | undefined,
  start: () => number | undefined, sources: WatchSource[]) {
  function fit() {
    const root = host.value
    const element = box()
    const largest = start()
    if (!root) return
    if (!element || largest === undefined) {
      root.style.removeProperty(fittedSizeProperty)
      return
    }
    let low: number = itemText.min
    let high = largest
    // The largest size that fits, by bisection; the smallest size stays when nothing fits.
    while (low < high) {
      const middle = Math.ceil((low + high) / 2)
      root.style.setProperty(fittedSizeProperty, `${middle}px`)
      if (fits(element)) low = middle
      else high = middle - 1
    }
    root.style.setProperty(fittedSizeProperty, `${low}px`)
  }

  const refit = () => void nextTick(fit)
  watch(sources, refit)
  onMounted(refit)
  useResizeObserver(() => start() === undefined ? undefined : host.value, refit)
}
