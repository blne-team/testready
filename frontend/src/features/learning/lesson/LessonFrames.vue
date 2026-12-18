<script setup lang="ts">
import { computed, useTemplateRef } from 'vue'
import type { LearnerLesson, MeasuredBox } from '@testready/shared'
import { useI18nStore } from '@/i18n/store'
import { textLanguage } from '../objects/language'
import LessonPageView from './LessonPageView.vue'
import { frameTitleHeight, type FrameBox } from './frames'
import type { LessonPlayback } from './useLessonPlayback'

/**
 * A lesson's pages as frames on its board, as far as the lesson has reached, in the board's world, each titled with its
 * number. Earlier pages stay as they were left. Clicking a page away from its objects clears the selection. `measure`
 * gives where the browser laid out the lesson's objects, in board units, as the tutor reads the board.
 */
const props = defineProps<{
  lesson: LearnerLesson
  playback: LessonPlayback
  frames: readonly FrameBox[]
  /** The board's selection, which may hold objects of the lesson. */
  selected: readonly string[]
  mediaUrl: (media: string) => string
}>()
const emit = defineEmits<{ select: [id: string, multiple: boolean]; clear: [] }>()
const i18n = useI18nStore()
const { board } = props.playback
const titleStyle = { height: `${frameTitleHeight}px`, fontSize: `${frameTitleHeight / 2}px` }
const pages = computed(() => props.lesson.pages.slice(0, props.frames.length).map((page, index) => {
  const box = props.frames[index]!
  return { page, style: { left: `${box.x}px`, top: `${box.y}px`, width: `${box.width}px`, height: `${box.height}px` } }
}))

function clickPage(event: MouseEvent) {
  if (!(event.target as Element).closest('[data-object-id], button, a, input, label')) emit('clear')
}

const root = useTemplateRef<HTMLElement>('root')
/** The part of `rect` inside `port`, as a box. */
function within(rect: DOMRect, port: DOMRect | undefined) {
  if (!port) return { left: rect.left, top: rect.top, width: rect.width, height: rect.height }
  const left = Math.max(rect.left, port.left)
  const top = Math.max(rect.top, port.top)
  return { left, top, width: Math.max(0, Math.min(rect.right, port.right) - left), height: Math.max(0, Math.min(rect.bottom, port.bottom) - top) }
}

/**
 * The box of each object `ids` names on the board, in board units: where its page lays it out, the part a region that
 * scrolls shows of it. A page's layout scales with its frame, so its place on the frame, in the frame's world size, is
 * its place on the board, whatever the camera shows.
 */
function measure(ids: readonly string[]): { id: string; box: MeasuredBox }[] {
  const frames = [...root.value?.querySelectorAll<HTMLElement>('[data-board-frame]') ?? []]
  return ids.flatMap(id => frames.flatMap((frame, index) => {
    const element = frame.querySelector<HTMLElement>(`[data-object-id="${CSS.escape(id)}"]`)
    if (!element) return []
    const world = props.frames[index]!
    const outer = frame.getBoundingClientRect()
    const scale = world.width / outer.width
    const shown = within(element.getBoundingClientRect(), element.closest('[data-scrolls]')?.getBoundingClientRect())
    const at = (value: number) => Math.round(value * scale)
    return [{ id, box: { x: world.x + at(shown.left - outer.left), y: world.y + at(shown.top - outer.top), width: at(shown.width), height: at(shown.height) } }]
  }))
}
defineExpose({ measure })
</script>

<template>
  <div ref="root">
    <div v-for="({ page, style }, index) in pages" :key="page.id" data-board-frame class="pointer-events-auto absolute" :style="style" @click="clickPage">
      <p class="absolute bottom-full left-0 flex items-start font-medium whitespace-nowrap text-muted-foreground" :style="titleStyle" aria-hidden="true">
        {{ i18n.t('lessonPage', { n: index + 1, total: lesson.pages.length }) }}
      </p>
      <LessonPageView class="size-full" v-bind="textLanguage(lesson.lang)" :page="page" :board="board" :selected="selected" :media-url="mediaUrl"
        :aria-label="i18n.t('lessonPage', { n: index + 1, total: lesson.pages.length })"
        @select="(id, multiple) => emit('select', id, multiple)" />
    </div>
  </div>
</template>
