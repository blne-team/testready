<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, useTemplateRef, watch } from 'vue'
import { usePreferredReducedMotion } from '@vueuse/core'
import { readAnimation, type BoardObjectOf, type LottieAnimation } from '@testready/shared'
import type { AnimationItem } from 'lottie-web'
import { storedFile } from '@/app/requests/http'
import { useActiveLesson } from '../player/useLessonPlayback'

/**
 * A lesson's Lottie animation, drawn in SVG by the light build of lottie-web, which runs none of an animation's
 * expressions. The file is read whole and checked (`readAnimation`) before the player gets it, so an animation that would
 * load an image or a font from elsewhere shows its alt text instead. `playhead`, the value a cue or a control gives it
 * (0 its first frame, 1 its last), holds it at that frame; without one it plays at its own speed, once or with `loop`
 * again and again, and where motion is reduced, or the lesson is a picture (`still`), it shows its last frame (a loop, its first).
 */
const props = defineProps<{ item: BoardObjectOf<'animation', 'page'>; src: string; playhead?: number }>()
const container = useTemplateRef<HTMLDivElement>('container')
const reduced = usePreferredReducedMotion()
const { still } = useActiveLesson()
const player = shallowRef<AnimationItem>()
const read = shallowRef<LottieAnimation>()
const failed = ref(false)
const aspectRatio = computed(() => read.value && `${read.value.width} / ${read.value.height}`)
let loading: AbortController | undefined

async function load(src: string) {
  loading?.abort()
  const controller = new AbortController()
  loading = controller
  player.value?.destroy()
  player.value = undefined
  failed.value = false
  try {
    const [{ default: lottie }, data] = await Promise.all([
      import('lottie-web/build/player/lottie_light'),
      storedFile(src, controller.signal).then(response => response.json() as Promise<unknown>),
    ])
    const animation = readAnimation(data)
    if (controller.signal.aborted || !container.value) return
    if (!animation) {
      failed.value = true
      return
    }
    read.value = animation
    player.value = lottie.loadAnimation({
      container: container.value, renderer: 'svg', loop: !!props.item.loop, autoplay: false,
      animationData: data as object, rendererSettings: { preserveAspectRatio: 'xMidYMid meet' },
    })
    container.value.querySelector('svg')?.setAttribute('aria-hidden', 'true')
    present()
  } catch {
    if (!controller.signal.aborted) failed.value = true
  }
}

/** Holds the frame the playhead gives, or plays at the animation's own speed, or rests where motion is reduced. */
function present() {
  const animation = player.value
  if (!animation) return
  const last = Math.max(0, animation.totalFrames - 1)
  if (props.playhead !== undefined) animation.goToAndStop(Math.min(last, props.playhead * animation.totalFrames), true)
  else if (still || reduced.value === 'reduce') animation.goToAndStop(props.item.loop ? 0 : last, true)
  else if (animation.isPaused) animation.play()
}

onMounted(() => watch(() => props.src, load, { immediate: true }))
watch(() => [props.playhead, reduced.value], present)
onBeforeUnmount(() => {
  loading?.abort()
  player.value?.destroy()
})
</script>

<template>
  <div class="relative grid size-full place-items-center" :data-drawing="!player && !failed || undefined">
    <div ref="container" class="max-h-full max-w-full" :class="aspectRatio ? 'w-full' : 'size-full'" :style="{ aspectRatio }"
      :role="item.decorative ? undefined : 'img'" :aria-label="item.decorative ? undefined : item.alt" :aria-hidden="item.decorative || undefined" />
    <p v-if="failed && item.alt" class="absolute inset-0 grid place-items-center p-2 text-center text-sm text-board-muted">{{ item.alt }}</p>
  </div>
</template>
