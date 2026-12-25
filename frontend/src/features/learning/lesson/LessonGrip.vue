<script setup lang="ts">
import { computed, ref } from 'vue'
import type { FigurePose, LessonGrip } from '@testready/shared'
import { figureStyle } from '../objects/presentation'
import { useActiveLesson } from './useLessonPlayback'

/**
 * Where the learner takes hold of an object of a figure: an unseen surface over it, above whatever lies on it, that moves
 * with it. Pulling it turns or moves the object, which sets the controls it is bound to (`grips`), so everything else they
 * move follows. The control itself stays on the page, for the keyboard and to read its value. Letting go without having
 * moved is a click, which selects the object.
 */
const props = defineProps<{ grips: LessonGrip[]; present: () => FigurePose }>()
const emit = defineEmits<{ select: [event: MouseEvent] }>()
const { frame, interact } = useActiveLesson()
const style = computed(() => figureStyle(props.present()))
const held = ref(false)
let moved = false

/** Closer to its pivot than this, in pixels, a pointer has no direction to turn by. */
const pivotPx = 6
/** The way from one direction to another by the shorter side, in degrees. */
const shorter = (degrees: number) => ((degrees + 540) % 360 + 360) % 360 - 180

function hold(event: PointerEvent) {
  const surface = event.currentTarget as HTMLElement
  // The surface moves with the object, and its place does not.
  const place = surface.parentElement!.getBoundingClientRect()
  const pose = props.present()
  const start = { x: event.clientX, y: event.clientY }
  const pulls = props.grips.map(({ control, track, from, to, pivot = [50, 50] }) => {
    const current = frame.value.control(control)
    const position = current?.kind === 'control' ? current.value : 0
    if (track !== 'rotate') {
      const side = track === 'x' ? place.width : place.height
      return (at: typeof start) => interact(control, Math.min(1, Math.max(0, position + (track === 'x' ? at.x - start.x : at.y - start.y) / side * 100 / (to - from))))
    }
    const centre = { x: place.left + place.width * (pivot[0] + (pose.x ?? 0)) / 100, y: place.top + place.height * (pivot[1] + (pose.y ?? 0)) / 100 }
    const direction = (at: typeof start) => Math.hypot(at.x - centre.x, at.y - centre.y) < pivotPx ? undefined : Math.atan2(at.y - centre.y, at.x - centre.x) * 180 / Math.PI
    let last = direction(start)
    let turned = 0
    // A control over whole turns goes round; any other stops at its ends.
    const whole = (to - from) % 360 === 0
    return (at: typeof start) => {
      const now = direction(at)
      if (now === undefined) return
      if (last !== undefined) turned += shorter(now - last)
      last = now
      const share = position + turned / (to - from)
      interact(control, whole ? share - Math.floor(share) : Math.min(1, Math.max(0, share)))
    }
  })
  surface.setPointerCapture(event.pointerId)
  held.value = true
  moved = false
  const pull = (event: PointerEvent) => {
    moved = true
    for (const move of pulls) move({ x: event.clientX, y: event.clientY })
  }
  const end = new AbortController()
  const release = () => {
    held.value = false
    end.abort()
  }
  surface.addEventListener('pointermove', pull, { signal: end.signal })
  for (const ending of ['pointerup', 'pointercancel', 'lostpointercapture']) surface.addEventListener(ending, release, { signal: end.signal })
}
</script>

<template>
  <div class="lesson-grip pointer-events-none absolute z-1">
    <div class="pointer-events-auto size-full touch-none select-none" :class="held ? 'cursor-grabbing' : 'cursor-grab'" :style="style" aria-hidden="true"
      @pointerdown.stop.prevent="hold" @click.stop="event => moved || emit('select', event)" />
  </div>
</template>
