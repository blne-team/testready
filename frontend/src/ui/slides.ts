import DOMPurify from 'dompurify'
import { pptxToHtml } from '@jvmr/pptx-to-html'

/** A presentation's slide as a viewer shows it: its sanitized HTML, laid out at the deck's slide size in pixels. */
export interface Slide { html: string; width: number; height: number }

/**
 * The slides of a presentation (`.pptx`) drawn in the browser by `@jvmr/pptx-to-html`: each slide one root element at the
 * deck's own slide size (`sldSz`), laid out with inline styles, its pictures embedded as `data:` images. The HTML is
 * sanitized before anything shows it: a slide's words stay text, and nothing it holds runs, links away or loads from
 * elsewhere. A slide without its size is not one the renderer drew, and fails the deck.
 */
export async function presentationSlides(data: ArrayBuffer): Promise<Slide[]> {
  return (await pptxToHtml(data)).map(slide => {
    const body = DOMPurify.sanitize(slide, {
      RETURN_DOM: true,
      FORBID_TAGS: ['style', 'a', 'form', 'input', 'button', 'iframe', 'object', 'embed', 'link', 'meta', 'base'],
      ALLOWED_URI_REGEXP: /^data:image\/(?:png|jpeg|gif|webp|svg\+xml|bmp);base64,/i,
    })
    const root = body?.firstElementChild as HTMLElement | null | undefined
    const [width, height] = [parseFloat(root?.style.width ?? ''), parseFloat(root?.style.height ?? '')]
    if (!body || !(width > 0 && height > 0)) throw new Error('The slide has no size')
    return { html: body.innerHTML, width, height }
  })
}
