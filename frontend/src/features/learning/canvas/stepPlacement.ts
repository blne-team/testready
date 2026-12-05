import { canvasLimits, canvasSizes, type CanvasItem, type CanvasShape } from '@testready/shared'

export function stepPlacement(size: Pick<CanvasShape, 'width' | 'height'>, step: { frame: CanvasItem; items: CanvasItem[] },
  items: CanvasItem[], findSpot: (size: Pick<CanvasShape, 'width' | 'height'>, step: { frame: CanvasItem; items: CanvasItem[] }) => { x: number; y: number } | undefined) {
  const { frame, items: content } = step
  const available = findSpot(size, step)
  if (available) return { origin: available, existing: items }

  // Extend a full step downward and move the material below it by the same amount.
  const padding = canvasSizes.step.padding
  const bottom = frame.y + frame.height
  const origin = { x: frame.x + padding, y: bottom + padding }
  const height = frame.height + size.height + padding * 2
  const width = Math.max(frame.width, size.width + padding * 2)
  const shift = height - frame.height
  if (height > canvasLimits.dimension || width > canvasLimits.dimension ||
      origin.x > canvasLimits.coordinate || origin.y > canvasLimits.coordinate ||
      items.some(item => item.y >= bottom && item.y + shift > canvasLimits.coordinate)) return undefined
  const contained = new Set(content.map(item => item.id))
  const existing = items.map(item => item.id === frame.id ? { ...item, width, height }
    : item.y >= bottom && !contained.has(item.id) ? { ...item, y: item.y + shift } : item)
  return { origin, existing }
}
