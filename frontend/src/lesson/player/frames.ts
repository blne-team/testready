import { computed, onMounted, watch } from 'vue'
import { lessonFrame } from '@testready/shared'
import type { LessonPlayback } from './useLessonPlayback'

/** The height of a page's title above its frame, in world units. */
export const frameTitleHeight = lessonFrame.title

export type FrameBox = { x: number; y: number; width: number; height: number }

const frameBox = (index: number): FrameBox =>
  ({ x: index * (lessonFrame.width + lessonFrame.gap), y: 0, width: lessonFrame.width, height: lessonFrame.height })

/**
 * The frames of a lesson's pages on its board, as far as playback has reached, and the camera that follows the lesson:
 * it fits the first page, with its title, at the start and moves to each step's page, and every step, Play, or `fitPage` brings the
 * current page back into view, however the learner moved the board meanwhile.
 */
export function useLessonFrames(playback: LessonPlayback, show: (box: FrameBox, animate: boolean) => void) {
  const index = computed(() => Math.max(0, playback.pages.value.indexOf(playback.board.value.page)))
  const frames = computed(() => Array.from({ length: index.value + 1 }, (_, page) => frameBox(page)))
  const fitPage = (animate = true) => {
    const box = frameBox(index.value)
    show({ ...box, y: box.y - lessonFrame.title, height: box.height + lessonFrame.title }, animate)
  }

  watch(playback.applied, () => fitPage())
  watch(playback.playing, playing => { if (playing) fitPage() })
  onMounted(() => fitPage(false))

  return { frames, fitPage }
}
