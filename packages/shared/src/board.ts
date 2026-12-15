import { z } from 'zod'
import { boardObject, type BoardObject } from './board-object-schema.ts'
import { boardObjectLimits, type BoardBox, type BoardView } from './board-object.ts'
import { lessonPageRatio } from './lesson.ts'
import { uuidPattern } from './ids.ts'
import { boardLimits } from './limits.ts'
import type { MaterialReference } from './material.ts'

/**
 * A lesson page on its board, in world units: 16:10, wide enough for the page's own layout, with its title above it. The
 * pages sit in a row half a page apart, so a page the camera fits to the board stands alone: its neighbours stay out of
 * view on any common screen instead of showing as a cut-off strip at the edge.
 */
const frameWidth = 1600
export const lessonFrame = { width: frameWidth, height: frameWidth / lessonPageRatio, gap: frameWidth / 2, title: 64 } as const

const columns = 3
const card = { width: 360, height: 220 }
const taughtWidth = 960
/**
 * The bands of a lesson's player and of a page the tutor taught, in pixels, as the browser lays them out: the taught page's
 * caption above its page, and the player's subtitle band (three lines) over its row of controls, docked under the page.
 */
export const lessonPlayerBands = { caption: 28, subtitles: 72, controls: 48 } as const
/** What a taught page keeps around its 16:10 page on the board: its caption above it and its player below. */
const taughtChrome = lessonPlayerBands.caption + lessonPlayerBands.subtitles + lessonPlayerBands.controls

/**
 * The size of a note, the area the tutor keeps a new figure within, the cards and heading
 * of a board laid out for the learner (a Mistake board), and `columns` cards to a row under a heading as wide as the row.
 */
export const boardSizes = {
  note: { width: 240, height: 156 }, figure: { width: 500, height: 350 },
  columns, card, heading: { width: card.width * columns + boardLimits.layoutGap * (columns - 1), height: 72 },
  /** A document viewer: a 16:9 page with its controls below. */
  document: { width: 744, height: 470 },
  /** A page the tutor teaches: a 16:10 page with its caption above and its player below. */
  lesson: { width: taughtWidth, height: taughtWidth / lessonPageRatio + taughtChrome },
} as const

/** A board object on the learner's layer, whoever drew it. */
export type BoardItem = BoardObject<'board'> & {
  /**
   * The sources of a tutor item the learner kept, written by the Worker alone: a learner's save keeps each item's evidence
   * as stored. The board shows the item while the learner can read every source.
   */
  evidence?: MaterialReference[]
}

/**
 * A board's items at a revision, whole: everything on it the learner can see, their own items and the tutor items they
 * kept, which they move, edit and erase alike, in board order (`inBoardOrder`).
 */
export interface BoardContent {
  revision: number
  items: BoardItem[]
}

/**
 * A page of a board's items in board order at `revision`, about `pageLimits.boardBytes` of them; `nextCursor` reads the
 * page after it, null on the last. A board is read whole by reading its pages at one revision.
 */
export interface BoardItemsPage extends BoardContent {
  nextCursor: string | null
}

/**
 * The order of a board's items, which is the order they are drawn in: the order they were made, as their UUIDv7 ids
 * sort. The Worker reads items in this order and the browser keeps them in it.
 */
export const inBoardOrder = <T extends { id: string }>(items: readonly T[]) => [...items].sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0)

/** Changes to a board's items: items added or changed, as they now are (`put`), and the ids of items removed (`remove`). */
export interface BoardChanges {
  put: BoardItem[]
  remove: string[]
}

/** What keeping a tutor proposal put on the board (`PUT …/proposals/:proposal`), as the board shows it, and the board's revision after. */
export interface KeptProposal {
  revision: number
  kept: BoardItem[]
}

/** What the tutor proposes for the board: new items (including notes and taught pages), and edits of selected items. */
export interface BoardProposal {
  shapes: BoardItem[]
  updates: BoardItem[]
}

/**
 * The fields of one save of the learner's changes to a board's items (`BoardChanges`): its items without their evidence,
 * which only the Worker writes, so a save keeps each item's evidence as stored. A save changes each item at most once
 * (`changesEachItemOnce`); it is bounded by its body (`requestBodyLimits.board`) and each item by its kind
 * (`boardObjectLimits`), a board by nothing.
 */
export const boardChangesFields = { put: z.array(boardObject('board')), remove: z.array(z.string().regex(uuidPattern)) }
export const changesEachItemOnce = ({ put, remove }: BoardChanges) => new Set([...put.map(item => item.id), ...remove]).size === put.length + remove.length

/** Leave the whole row of authored pages free, including titles and steps still to come. */
export function taughtPageFits({ x, y }: Pick<BoardBox, 'x' | 'y'>, lecture: boolean) {
  const { width, height } = boardSizes.lesson
  const { coordinate } = boardObjectLimits
  return x >= -coordinate && y >= -coordinate && x + width <= coordinate && y + height <= coordinate
    && (!lecture || y >= lessonFrame.height + boardLimits.layoutGap || y + height <= -lessonFrame.title - boardLimits.layoutGap)
}

/** Find free page positions on the loaded board, starting beside a selection or below the current lecture frame. */
export function taughtPageSpots(items: readonly BoardItem[], selected: readonly string[], view: BoardView, frame?: BoardBox) {
  const { width, height } = boardSizes.lesson
  const { layoutGap: gap, pageSpots } = boardLimits
  const spots: { x: number; y: number }[] = []
  const anchor = items.find(item => item.kind === 'lesson' && selected.includes(item.id)) ?? items.find(item => selected.includes(item.id))
  const x = Math.round(frame?.x ?? view.x + (view.width - width) / 2)
  const y = Math.round(frame ? lessonFrame.height + gap : view.y + (view.height - height) / 2)
  function consider(left: number, top: number) {
    const spot = { x: left, y: top }
    if (spots.length >= pageSpots || !taughtPageFits(spot, !!frame) || spots.some(s => s.x === left && s.y === top)) return
    if (!items.some(({ box }) => left < box.x + box.width + gap && box.x < left + width + gap
      && top < box.y + box.height + gap && box.y < top + height + gap)) spots.push(spot)
  }
  if (anchor) {
    const box = anchor.box
    consider(box.x + box.width + gap, box.y)
    consider(box.x, box.y + box.height + gap)
  }
  consider(x, y)
  // Try neighbouring cells before the first empty row below the board. Never scan an unbounded grid.
  for (let i = 1; i <= pageSpots && spots.length < pageSpots; i++) {
    consider(x + i * (width + gap), y)
    consider(x, y + i * (height + gap))
    consider(x - i * (width + gap), y)
    consider(x, y - i * (height + gap))
  }
  if (spots.length < pageSpots) {
    const bottom = items.reduce((edge, item) => Math.max(edge, item.box.y + item.box.height + gap), y)
    consider(x, bottom)
  }
  return spots
}
