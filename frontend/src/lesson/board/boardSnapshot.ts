import type { BoardItem } from '@testready/shared'
import { canvasToJpegDataUrl, imageSides } from '@/ui/documents/image'
import { boardLayout, boardBounds } from './board-map'

/** A picture of one item's view: its image, or its drawing as an SVG image in its own colour. */
async function picture(element: Element) {
  const image = element.querySelector('img')
  if (image) return image.complete && image.naturalWidth ? image : undefined
  const svg = element.querySelector('svg')
  if (!svg) return undefined
  const copy = svg.cloneNode(true) as SVGSVGElement
  copy.setAttribute('xmlns', 'http://www.w3.org/2000/svg')
  copy.style.color = getComputedStyle(svg).color
  const drawn = new Image()
  drawn.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(new XMLSerializer().serializeToString(copy))}`
  await drawn.decode()
  return drawn
}

/** The board an item's view is drawn on (`--board`): the paper of the learner's board, or a lesson page's chalkboard. */
const boardUnder = (element: Element) => getComputedStyle(element).getPropertyValue('--board').trim()

/**
 * A picture of the given items alone, as the board's item layer draws them (each under `[data-item-id]`), each on the
 * board it is drawn on, as the learner sees it (the paper, or a lesson page's chalkboard, whose chalk reads only on it),
 * at up to world scale; undefined when none of them is drawn. The space between them takes the first item's board.
 */
export async function boardSnapshot(layer: HTMLElement, items: readonly BoardItem[]) {
  if (!items.length) return undefined
  const { margin } = boardLayout
  const area = boardBounds(items.map(item => item.box))
  const scale = Math.min(1, imageSides.full / (Math.max(area.width, area.height) + margin * 2))
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round((area.width + margin * 2) * scale))
  canvas.height = Math.max(1, Math.round((area.height + margin * 2) * scale))
  const context = canvas.getContext('2d')!
  const views = items.flatMap(item => {
    const element = layer.querySelector(`[data-item-id="${item.id}"]`)
    return element ? [{ item, element }] : []
  })
  if (!views.length) return undefined
  context.fillStyle = boardUnder(views[0]!.element)
  context.fillRect(0, 0, canvas.width, canvas.height)
  let drawn = false
  for (const { item, element } of views) {
    const image = await picture(element)
    if (!image) continue
    const { x, y, width, height } = item.box
    const left = (x - area.x + margin) * scale
    const top = (y - area.y + margin) * scale
    context.fillStyle = boardUnder(element)
    context.fillRect(left, top, width * scale, height * scale)
    context.drawImage(image, left, top, width * scale, height * scale)
    drawn = true
  }
  return drawn ? canvasToJpegDataUrl(canvas, imageSides.full) : undefined
}
