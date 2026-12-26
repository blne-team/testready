import { formulasLoaded } from '@/ui/text/markdown'

/** What a lesson page draws after it is mounted: a plot or an animation while it is being drawn, and a diagram until it is drawn or fails. */
const drawing = '[data-drawing], .md-mermaid:not([data-state="ready"], [data-state="error"])'

const nextFrame = () => new Promise(resolve => requestAnimationFrame(resolve))

/** Waits until everything on the lesson page in `root` is drawn, its formulas, pictures and typefaces loaded, or until `signal` aborts. */
export async function drawn(root: HTMLElement, signal: AbortSignal) {
  // What a loaded picture brings with it (its named parts) is there a frame later.
  for (let still = 0; still < 2 && !signal.aborted;) {
    await formulasLoaded()
    await nextFrame()
    const images = [...root.querySelectorAll('img')]
    // A picture below the fold of a region that scrolls would otherwise never load.
    for (const image of images) image.loading = 'eager'
    still = document.fonts.status === 'loaded' && images.every(image => image.complete) && !root.querySelector(drawing) ? still + 1 : 0
  }
}

/** Whether a part of the lesson page in `root` that scrolls holds more than it shows, within a pixel or two of rounding. */
export const wordsCut = (root: HTMLElement) => [...root.querySelectorAll('[data-scrolls]')]
  .some(part => part.scrollHeight > part.clientHeight + 2 || part.scrollWidth > part.clientWidth + 2)
