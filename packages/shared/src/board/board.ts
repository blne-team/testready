import { type BoardObject } from './board-object-schema.ts'
import { lessonPageRatio } from '../lesson/lesson.ts'
import type { MaterialReference } from '../content/material.ts'

/**
 * A lesson page on its board, in world units: 16:10, wide enough for the page's own layout, with its title above it. The
 * pages sit in a row half a page apart, so a page the camera fits to the board stands alone: its neighbours stay out of
 * view on any common screen instead of showing as a cut-off strip at the edge.
 */
const frameWidth = 1600
export const lessonFrame = { width: frameWidth, height: frameWidth / lessonPageRatio, gap: frameWidth / 2, title: 64 } as const

/**
 * The bands of a lesson's player and of a page the tutor taught, in pixels, as the browser lays them out: the taught page's
 * caption above its page, and the player's subtitle band (three lines) over its row of controls, docked under the page.
 */
export const lessonPlayerBands = { subtitles: 72, controls: 48 } as const

/** A board object on the learner's layer, whoever drew it. */
export type BoardItem = BoardObject<'board'> & {
  /**
   * The sources of a tutor item the learner kept, written by the Worker alone: a learner's save keeps each item's evidence
   * as stored. The board shows the item while the learner can read every source.
   */
  evidence?: MaterialReference[]
}
