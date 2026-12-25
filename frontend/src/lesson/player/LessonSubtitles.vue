<script setup lang="ts">
import { computed, ref, useTemplateRef, watch } from 'vue'
import { useResizeObserver } from '@vueuse/core'
import { lessonPlayerBands, stepWords } from '@testready/shared'
import { useI18nStore } from '@/i18n/store'
import { textLanguage } from '../objects/language'
import type { LessonPlayback } from './useLessonPlayback'

/**
 * The current step's words (`stepWords`: its caption, else what it says), as a subtitle while it is said, like a video's, in a band of its own above the player's
 * controls: it keeps a fixed height, scrolling a long narration within it, so it never covers the lesson and nothing
 * moves from step to step. With captions off the band goes. A narration that fails to play shows here too.
 */
const props = defineProps<{ playback: LessonPlayback; lang: string }>()
const words = computed(() => props.playback.step.value && stepWords(props.playback.step.value))
const band = `${lessonPlayerBands.subtitles}px`
const i18n = useI18nStore()
const spoken = useTemplateRef<HTMLElement>('spoken')
/** The words outgrow their band and scroll in it, so the keyboard has to reach them too. */
const scrolls = ref(false)
const measure = () => { scrolls.value = !!spoken.value && spoken.value.scrollHeight > spoken.value.clientHeight }
useResizeObserver(spoken, measure)
watch(spoken, measure, { flush: 'post' })
</script>

<template>
  <div v-if="playback.captions.value || playback.failed.value" class="lesson-subtitles flex w-full items-end justify-center" aria-live="polite">
    <p v-if="playback.failed.value" class="rounded-lg bg-destructive px-3 py-1.5 text-center text-sm text-destructive-foreground shadow-sm" role="alert">
      {{ i18n.t('lectureNarrationPlaybackError') }}
    </p>
    <p v-else-if="words" :key="playback.applied.value" ref="spoken" :tabindex="scrolls ? 0 : undefined" :class="scrolls && 'pointer-events-auto'"
      class="max-h-full max-w-2xl overflow-y-auto rounded-lg bg-foreground/85 px-3 py-1.5 text-center text-sm leading-snug text-pretty text-background shadow-sm wrap-anywhere">
      <span v-if="playback.exploring.value" class="me-2 rounded bg-background/15 px-1.5 py-0.5 text-xs font-semibold">{{ i18n.t('lectureNarration') }}</span>
      <bdi v-bind="textLanguage(lang)">{{ words }}</bdi>
    </p>
  </div>
</template>

<style scoped>
/* Three lines of subtitles with their padding (0.75rem): a fixed band, so the board fits the page above it once. */
.lesson-subtitles { height: v-bind(band); line-height: calc((v-bind(band) - 0.75rem) / 3); font-size: 0.875rem; }
</style>
