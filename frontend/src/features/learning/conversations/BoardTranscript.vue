<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, useTemplateRef, watch } from 'vue'
import { useResizeObserver } from '@vueuse/core'
import { Focus } from '@lucide/vue'
import type { BoardItem } from '@testready/shared'
import { useI18nStore } from '@/i18n/store'
import { Button } from '@/ui/components/button'
import TutorConversation from '@/tutor/TutorConversation.vue'
import type { TranscriptCamera } from '@/tutor/layout'
import type { BoardCamera } from '../board/useBoardCamera'
import { boardLayout, transcriptFrame } from '../board/board-map'
import TranscriptDrawing from './TranscriptDrawing.vue'
import type { LearningConversation } from './useLearningConversation'

/**
 * One continuous column in the board's world. The transcript grows down, leaving every lesson frame and learner
 * item in place. On a narrow screen the same turns use native scrolling like the lesson's reading column.
 */
const props = defineProps<{
  tutor: LearningConversation
  canAsk: boolean
  items: ReadonlyMap<string, BoardItem>
  mediaUrl: (media: string) => string
  camera?: BoardCamera
  left?: number
}>()
const { conversation, tutorOpen, saveToBoard, discardDrawing, askAboutStep, inspect, streamed } = props.tutor
const i18n = useI18nStore()
const root = useTemplateRef<HTMLElement>('root')
const { camera } = props
const { margin, transcriptWidth } = boardLayout
const width = computed(() => Math.min(transcriptWidth, Math.max(1, (camera?.size.value.width ?? 0) - 2 * margin)))
const x = computed(() => (props.left ?? 0) - width.value - margin)
const placement = computed(() => camera && { left: x.value + 'px', width: width.value + 'px' })
let following = true
let restore: (() => void) | undefined

function navigate(explicit: boolean, resume?: HTMLElement) {
  const element = root.value
  if (!camera || !element || !camera.size.value.width || (!explicit && !following)) return
  if (explicit) following = true
  const turn = resume ?? (conversation.pending.value ? undefined : element.querySelector<HTMLElement>('[data-turn]:last-of-type'))
  const start = turn ? (turn.getBoundingClientRect().top - element.getBoundingClientRect().top) / camera.view.value.zoom : undefined
  const frame = transcriptFrame(element.offsetHeight, camera.usableHeight(), start)
  camera.showBox({ x: x.value, width: width.value, ...frame }, false)
}

const navigation: TranscriptCamera | undefined = camera && {
  latest: navigate,
  prepend(height) {
    following = false
    camera.panBy(0, -height * camera.view.value.zoom)
  },
}
if (camera) {
  // A pan, wheel or pinch is an explicit choice to stop following this reply.
  watch(camera.manual, () => { following = false }, { flush: 'sync' })
  useResizeObserver(root, () => navigate(false))
  watch([x, camera.size, () => camera.usableHeight()], () => {
    if (!restore && camera.size.value.width) restore = camera.readConversation()
    navigate(false)
  }, { flush: 'post' })
  onBeforeUnmount(() => restore?.())
}

onMounted(() => {
  const index = props.tutor.resumeTurn()
  const turn = index === undefined ? undefined : root.value?.querySelector<HTMLElement>(`[data-turn="${index}"]`)
  if (camera) {
    if (camera.size.value.width && !restore) restore = camera.readConversation()
    navigate(true, turn ?? undefined)
    if (turn) following = false
    return
  }
  const panel = conversation.view.value
  const log = panel?.transcript
  if (log && turn) log.scrollTop += turn.getBoundingClientRect().top - log.getBoundingClientRect().top
  else if (conversation.pending.value || conversation.turns.value.length) void panel?.jumpToLatest()
})

function focusControl(event: FocusEvent) {
  if (!camera || !(event.target instanceof HTMLElement) || !event.target.matches(':focus-visible')) return
  const rect = event.target.getBoundingClientRect()
  const start = camera.worldPoint(camera.surfacePoint(rect.left, rect.top))
  camera.reveal([{ ...start, width: rect.width / camera.view.value.zoom, height: rect.height / camera.view.value.zoom }])
}

function pageKey(event: KeyboardEvent) {
  if (!camera || event.defaultPrevented || !(event.target instanceof HTMLElement) || event.target.closest('input, textarea, [role="slider"]')) return
  if (event.key === 'End') navigate(true)
  else if (event.key === 'Home') {
    following = false
    camera.showBox({ x: x.value, y: 0, width: width.value, height: Math.max(1, camera.usableHeight() - 2 * margin) }, false)
  }
  else if (event.key === 'PageDown' || event.key === 'PageUp') camera.panBy(0, (event.key === 'PageUp' ? 1 : -1) * (camera.usableHeight() - margin))
  else return
  event.preventDefault()
}

function close() {
  tutorOpen.value = false
  void nextTick(() => conversation.focus())
}
</script>

<template>
  <div ref="root" data-board-thread data-own-keys class="pointer-events-auto min-h-0 min-w-0 select-text"
    :class="camera ? 'absolute top-0' : 'flex-1'"
    :style="placement" @focusin="focusControl" @keydown="pageKey">
    <TutorConversation :conversation="conversation" :can-ask="canAsk" canvas :camera="navigation" reportable
      :save-to-board="canAsk ? saveToBoard : undefined" :discard-drawing="discardDrawing" @close="close">
      <template #drawing="{ drawing, turn, proposed }">
        <div class="min-w-0">
          <TranscriptDrawing :drawing="drawing" :media-url="mediaUrl" :can-ask="canAsk && conversation.available.value && !conversation.busy.value"
            :proposed="proposed" @ask="(step, total) => askAboutStep(turn, step, total)" />
          <Button v-if="proposed || [...drawing.shapes, ...drawing.updates].some(item => items.has(item.id))" variant="ghost" size="sm"
            class="mt-1 pointer-coarse:h-11" :disabled="conversation.busy.value" @click="inspect(turn)">
            <Focus aria-hidden="true" />{{ i18n.t('lessonOpenBoard') }}
          </Button>
        </div>
      </template>
      <template #preview>
        <TranscriptDrawing v-if="streamed" :drawing="streamed" :media-url="mediaUrl" :can-ask="false" proposed />
      </template>
    </TutorConversation>
  </div>
</template>
