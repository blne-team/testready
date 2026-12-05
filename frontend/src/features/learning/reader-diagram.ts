import { canvasSizes, type CanvasItem } from '@testready/shared'
import { drawingBounds } from './canvas/canvas-map'

const connectorEndpointTolerance = 8

/** A step uses ordinary board items for its diagram. Recover their region from the nodes and connector geometry. */
export function readerDiagram(items: CanvasItem[]) {
  const connectors = items.filter(item => item.points && (item.kind === 'line' || item.kind === 'arrow'))
  const { diagramNode, arrowLabel } = canvasSizes
  return items.filter(item => {
    if (item.kind === 'rectangle' || item.kind === 'ellipse') {
      if (item.width === diagramNode.width && item.height === diagramNode.height) return true
      return connectors.some(({ x, y, points }) => {
        const at = (dx: number, dy: number) => x + dx >= item.x - connectorEndpointTolerance && x + dx <= item.x + item.width + connectorEndpointTolerance &&
          y + dy >= item.y - connectorEndpointTolerance && y + dy <= item.y + item.height + connectorEndpointTolerance
        return at(points![0]!, points![1]!) || at(points!.at(-2)!, points!.at(-1)!)
      })
    }
    if (item.kind === 'text' && item.width <= diagramNode.width) {
      return connectors.some(connector => {
        const box = drawingBounds(connector)
        return item.x < box.x + box.width + connectorEndpointTolerance && item.x + item.width > box.x - connectorEndpointTolerance &&
          item.y < box.y + box.height + connectorEndpointTolerance && item.y + item.height > box.y - arrowLabel.offset
      })
    }
    return connectors.includes(item)
  })
}
