import { boardComponents, type BoardColor, type BoardItem, type ObjectLayerKind } from '@testready/shared'

/** The items drawn in the object layer, also used for drawings in the transcript. */
export function isObjectItem(item: BoardItem): item is Extract<BoardItem, { kind: ObjectLayerKind }> {
  return boardComponents[item.kind].board.layer === 'object'
}

/** A box in world units: an item's, a lesson page's, or what the camera shows. */
export type BoardArea = { x: number; y: number; width: number; height: number }

/** What a press on the board does: select and move, pan, draw with the pen or the highlighter, or erase. */
export type BoardTool = 'select' | 'pan' | 'pen' | 'highlighter' | 'eraser'

/** An item's new box after the learner resized it; its points and paths keep their place in the box. */
export type ItemResize = Pick<BoardItem, 'id' | 'box'>

/** The selection box: how far the pointer moves before a drag selects, its outline width and the opacity of its fill. */
export const selectionBox = { dragDistance: 4, strokeWidth: 1, fillOpacity: .12 } as const
export const pointerButtons = { primary: 0, middle: 1 } as const
/** The colours of what is drawn by hand: the highlighter yellow, the pen ink. */
export const defaultItemColors = { highlighter: 'yellow', other: 'ink' } as const satisfies Record<string, BoardColor>

/** How long the camera takes to move to a page, unless the learner prefers reduced motion. */
export const cameraFlightMs = 450

/**
 * Board geometry in world units: the margin kept around what the camera shows and between items, the background grid's
 * spacing, the zoom range, how strongly the wheel zooms, and the most a document viewer's controls are scaled up so they
 * stay usable when a page is zoomed out.
 */
export const boardLayout = { margin: 24, transcriptWidth: 1000, readableZoom: .85, grid: 24, minZoom: .2, maxZoom: 3, maxViewerControlsZoom: 2.5, wheelZoom: .0015 } as const

/**
 * How items are handled, in world units: the selection outline's width, the size and corner radius of resize handles (in screen pixels),
 * the least movement a pen stroke records, how near a line the pointer still hits it, how far a note's link to its
 * document page sits from the note's edge, and the decimals an item's points keep.
 */
export const itemStyle = { selectedOutline: 2, resizeAnchor: 10, resizeAnchorRadius: 2, inkStep: 3, lineHit: 18, pointDecimals: 2 } as const

/** Media on the board: the caption band above a document viewer, and the band a linked note keeps free at its foot, in world units. */
export const boardMedia = { captionHeight: 28 } as const

/** The box around the given boxes. */
export function boardBounds(boxes: readonly BoardArea[]): BoardArea {
  const x = Math.min(...boxes.map(box => box.x))
  const y = Math.min(...boxes.map(box => box.y))
  const right = Math.max(...boxes.map(box => box.x + box.width))
  const bottom = Math.max(...boxes.map(box => box.y + box.height))
  return { x, y, width: right - x, height: bottom - y }
}
