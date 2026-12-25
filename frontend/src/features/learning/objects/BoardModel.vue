<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, useTemplateRef, watch } from 'vue'
import { Rotate3d, RotateCcw } from '@lucide/vue'
import { useElementSize } from '@vueuse/core'
import type { BoardObjectOf } from '@testready/shared'
import { useI18nStore } from '@/i18n/store'
import { Button } from '@/ui/components/button'
import { useActiveLesson } from '../lesson/useLessonPlayback'
import type { ModelScene } from './modelScene'

/**
 * A 3D model on a lesson page. The learner turns it with a finger, the mouse or the arrow keys, which pauses the lesson as
 * a control does, and finds a part by its name or by choosing it on the model. A step marks a part the same way (`marks`,
 * by part): the others are then seen through. Its parts move by the lesson's cues and controls. On a touch screen a pull to
 * the side turns it and one up or down scrolls the page.
 */
const props = defineProps<{ item: BoardObjectOf<'model', 'page'>; marks?: Readonly<Record<string, string>> }>()
const i18n = useI18nStore()
const { frame, interact, resetControl, hasOverride, still } = useActiveLesson()
const area = useTemplateRef<HTMLElement>('area')
const canvas = useTemplateRef<HTMLCanvasElement>('canvas')
const { width, height } = useElementSize(area)
const scene = shallowRef<ModelScene>()
const drawn = ref(false)
const chosen = ref<string>()
let partAt: (x: number, y: number) => string | undefined = () => undefined

/** How far a pull turns the model, in degrees to a pixel, a press of an arrow key in degrees, and how far up or down it goes. */
const turning = { pull: 0.5, key: 8, highest: 85 }
/** A press that moves less than this many pixels chooses a part. */
const stillPx = 4

let gone = false
onBeforeUnmount(() => { gone = true })
onMounted(async () => {
  const { modelScene } = await import('./modelScene')
  if (!gone) watch(() => props.item.parts, parts => { scene.value = modelScene(parts, part => frame.value.turns(props.item.id, part)) }, { immediate: true })
})

const poses = computed(() => new Map(props.item.parts.map(({ id }) => [id, frame.value.presentation(props.item.id, id)?.() ?? {}])))
const viewpoint = computed(() => frame.value.viewpoint(props.item.id))
const pointed = computed(() => new Set([...Object.keys(props.marks ?? {}), ...chosen.value ? [chosen.value] : []]))
watch([scene, poses, viewpoint, pointed, width, height], () => {
  if (!scene.value || !canvas.value || !viewpoint.value || width.value < 1 || height.value < 1) return
  // The board may be zoomed, so the picture is drawn as fine as it is seen.
  const zoom = canvas.value.getBoundingClientRect().width / width.value || 1
  partAt = scene.value.draw(canvas.value, { width: width.value, height: height.value, density: Math.min(3, Math.max(1, zoom * devicePixelRatio)) },
    viewpoint.value, part => poses.value.get(part) ?? {}, pointed.value)
  drawn.value = true
}, { flush: 'post' })

function turn(yaw: number, tilt: number) {
  interact(props.item.id, { yaw, tilt: Math.min(turning.highest, Math.max(-turning.highest, tilt)) })
}
let pulled = false
function hold(event: PointerEvent) {
  const from = viewpoint.value
  if (!from) return
  const surface = event.currentTarget as HTMLElement
  surface.setPointerCapture(event.pointerId)
  pulled = false
  const end = new AbortController()
  surface.addEventListener('pointermove', ({ clientX, clientY }) => {
    const [across, down] = [clientX - event.clientX, clientY - event.clientY]
    pulled ||= Math.hypot(across, down) > stillPx
    if (pulled) turn(from.yaw - across * turning.pull, from.tilt + down * turning.pull)
  }, { signal: end.signal })
  for (const ending of ['pointerup', 'pointercancel', 'lostpointercapture']) surface.addEventListener(ending, () => end.abort(), { signal: end.signal })
}
function press(event: MouseEvent) {
  const part = pulled ? undefined : at(event)
  // A press beside every part is the board's, which selects the object.
  if (!pulled && !part) return
  event.stopPropagation()
  if (part) choose(part)
}
function at(event: MouseEvent) {
  const box = canvas.value!.getBoundingClientRect()
  return partAt((event.clientX - box.left) / box.width, (event.clientY - box.top) / box.height)
}
const choose = (part: string) => { chosen.value = chosen.value === part ? undefined : part }
const arrows: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }
function keydown(event: KeyboardEvent) {
  const [yaw, tilt] = arrows[event.key] ?? []
  const from = viewpoint.value
  if (yaw === undefined || !from) return
  event.preventDefault()
  turn(from.yaw + yaw * turning.key, from.tilt + tilt! * turning.key)
}
/** The view the model is looked at from now, if it is one of its own. */
const viewed = (view: { yaw: number; tilt: number }) => viewpoint.value?.yaw === view.yaw && viewpoint.value.tilt === view.tilt
const chip = 'h-auto min-h-[2em] rounded-full border border-board-line bg-board-panel px-[0.8em] py-[0.15em] text-[length:0.8em] text-board-foreground hover:bg-board-line hover:text-board-foreground aria-pressed:border-board-accent aria-pressed:bg-board-accent aria-pressed:text-board pointer-coarse:min-h-[2.75rem] pointer-coarse:px-[1em]'
</script>

<template>
  <div class="pointer-events-auto flex size-full flex-col gap-[0.4em]" data-own-keys :data-drawing="!drawn || undefined">
    <div ref="area" class="relative min-h-0 flex-1 rounded-lg select-none" :class="still ? '' : 'cursor-grab touch-pan-y active:cursor-grabbing'"
      :role="still ? 'img' : 'application'" :aria-label="still ? item.alt : `${item.alt} ${i18n.t('modelTurn')}`" :tabindex="still ? undefined : 0"
      @pointerdown.stop="hold" @click="press" @keydown="keydown">
      <canvas ref="canvas" class="absolute inset-0 size-full" aria-hidden="true" />
    </div>
    <div class="flex flex-wrap items-center gap-x-[1.2em] gap-y-[0.4em]">
      <div class="flex flex-wrap gap-[0.4em]" role="group" :aria-label="i18n.t('modelParts')">
        <!-- What is not shown yet is not named either; its place is kept, so that the model does not move when it is. -->
        <Button v-for="part in item.parts" :key="part.id" variant="ghost" :class="[chip, { invisible: poses.get(part.id)?.opacity === 0 }]" :aria-pressed="pointed.has(part.id)" @click.stop="choose(part.id)">{{ part.text }}</Button>
      </div>
      <div v-if="item.views && item.views.length > 1" class="flex flex-wrap items-center gap-[0.4em]" role="group" :aria-label="i18n.t('modelViews')">
        <Rotate3d class="size-[1.2em] text-board-muted" aria-hidden="true" />
        <Button v-for="view in item.views" :key="view.id" variant="ghost" :class="chip" :aria-pressed="viewed(view)" @click.stop="turn(view.yaw, view.tilt)">{{ view.text }}</Button>
      </div>
      <Button v-if="hasOverride(item.id)" variant="ghost" size="icon-sm" class="size-[2em]" :aria-label="i18n.t('modelReset')" :title="i18n.t('modelReset')" @click.stop="resetControl(item.id)">
        <RotateCcw class="size-[1em]" aria-hidden="true" />
      </Button>
    </div>
  </div>
</template>
