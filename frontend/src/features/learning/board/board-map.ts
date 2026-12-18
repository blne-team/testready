import { boardComponents, boardObjectLimits, boardSizes, type BoardColor, type BoardObjectOf, type BoardItem, type ObjectLayerKind, type MaterialReference } from '@testready/shared'
import { itemText } from '../objects/useFittedText'
import type { useBoardMaterials } from './board-materials'
import type { usePagedDocuments } from '../materials/paged-documents'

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
/** A note's link to a document viewer on the same board, at a page of it. */
export type NoteAnchor = NonNullable<BoardObjectOf<'note', 'board'>['anchor']>
/** A document viewer on the board. */
export type DocumentItem = Extract<BoardItem, { kind: 'document' }>
/**
 * What the learner takes onto the board from a document viewer as an excerpt citing the section it shows: the words they
 * selected in it, or the whole section, in the material's `language` (none for a learner's own, whose language nothing
 * names), as the Markdown of the text items it takes.
 */
export type Excerpt = { reference: MaterialReference; text: string; language?: string }

/**
 * Document viewers and the notes linked to their pages. A board without them (a lesson preview) shows its frames and
 * drawings only.
 */
export interface BoardViewers {
  viewerPages: ReadonlyMap<string, number>
  materials: ReturnType<typeof useBoardMaterials>
  acquireDocument: ReturnType<typeof usePagedDocuments>
  notesByViewer: ReadonlyMap<string, BoardItem[]>
  canAnnotate: boolean
  pageAskBusy?: boolean
  canAskPage: (item: DocumentItem) => boolean
  canJumpToAnchor: (anchor: NoteAnchor) => boolean
}

/** The selection box: how far the pointer moves before a drag selects, its outline width and the opacity of its fill. */
export const selectionBox = { dragDistance: 4, strokeWidth: 1, fillOpacity: .12 } as const
export const pointerButtons = { primary: 0, middle: 1 } as const

/** How much one press of the zoom controls zooms out or in. */
export const zoomFactor = { out: .85, in: 1.18 } as const
/** The colours new items take: notes and the highlighter yellow, shapes blue, everything else ink. */
export const defaultItemColors = { note: 'yellow', shape: 'blue', highlighter: 'yellow', other: 'ink' } as const satisfies Record<string, BoardColor>

/** How long the camera takes to move to a page, unless the learner prefers reduced motion. */
export const cameraFlightMs = 450

/**
 * Board geometry in world units: the margin kept around what the camera shows and between items, the background grid's
 * spacing, the zoom range, how strongly the wheel zooms, and the most a document viewer's controls are scaled up so they
 * stay usable when a page is zoomed out.
 */
export const boardLayout = { margin: 24, transcriptWidth: 1000, readableZoom: .85, grid: 24, minZoom: .2, maxZoom: 3, maxViewerControlsZoom: 2.5, wheelZoom: .0015 } as const

/**
 * Show the growing end while streaming. On completion frame the latest exchange together if it fits at a
 * readable zoom. A longer exchange starts at its question and continues down the board.
 */
export function transcriptFrame(content: number, viewport: number, question?: number) {
  const { margin, readableZoom } = boardLayout
  const available = Math.max(1, viewport - 2 * margin)
  const start = question === undefined ? content : Math.max(0, question - margin)
  const height = Math.min(content, Math.max(available, Math.min(content - start, available / readableZoom)))
  return { y: Math.max(0, Math.min(content - height, start)), height }
}

/** How far the arrow keys move a selected item, in world units: a step, or with Shift a large step. */
export const keyboardNudge = { step: 4, large: 20 } as const

/**
 * How items are handled, in world units: the selection outline's width, the size and corner radius of resize handles (in screen pixels),
 * the least movement a pen stroke records, how near a line the pointer still hits it, how far a note's link to its
 * document page sits from the note's edge, and the decimals an item's points keep.
 */
export const itemStyle = { selectedOutline: 2, resizeAnchor: 10, resizeAnchorRadius: 2, inkStep: 3, lineHit: 18, anchorInset: 8, pointDecimals: 2 } as const

/** Default sizes of new items, an excerpt from a document viewer among them; a new line or arrow is `segment` long, and an added image fits within `image`. */
export const itemSizes = {
  note: boardSizes.note, shape: { width: 132, height: 70 }, text: { width: 240, height: 48 }, excerpt: { width: 360, height: 220 }, segment: 124,
  image: { width: 360, height: 270 },
} as const

/** How much room a character and a line of an item's words take at their normal size, in ems of `itemText.body`. */
const textMeasure = { charEm: 0.5, lineEm: 1.6 } as const

/**
 * The box of an excerpt holding `text`: `itemSizes.excerpt` wide, and tall enough for its lines at the board's text size
 * (`textMeasure`), within an item's largest side; its words shrink to fit what remains.
 */
export function excerptSize(text: string) {
  const { width, height } = itemSizes.excerpt
  const perLine = Math.floor(width / (textMeasure.charEm * itemText.body))
  const lines = text.split('\n').reduce((total, line) => total + Math.max(1, Math.ceil(line.length / perLine)), 0)
  return { width, height: Math.min(boardObjectLimits.dimension, Math.max(height, Math.ceil(lines * textMeasure.lineEm * itemText.body))) }
}

/** Media on the board: the caption band above a document viewer, and the band a linked note keeps free at its foot, in world units. */
export const boardMedia = { captionHeight: 28 } as const

/**
 * Whether the tutor reads an item from its data: words, plots, taught pages, and document viewers by their document and
 * page. A selection with any other item also goes to the tutor as a picture.
 */
export const describedItem = (item: BoardItem) => boardComponents[item.kind].family !== 'drawing' && item.kind !== 'image'

/** The box around the given boxes. */
export function boardBounds(boxes: readonly BoardArea[]): BoardArea {
  const x = Math.min(...boxes.map(box => box.x))
  const y = Math.min(...boxes.map(box => box.y))
  const right = Math.max(...boxes.map(box => box.x + box.width))
  const bottom = Math.max(...boxes.map(box => box.y + box.height))
  return { x, y, width: right - x, height: bottom - y }
}
