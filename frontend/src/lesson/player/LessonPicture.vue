<script setup lang="ts">
import { computed, onScopeDispose, toRef, useTemplateRef, watch } from 'vue'
import { useElementSize, useElementVisibility } from '@vueuse/core'
import { lessonFrame, lessonPageRatio, type LearnerLesson, type LessonPosition } from '@testready/shared'
import { textLanguage } from '../objects/language'
import { provideLessonMacros } from '../objects/lessonMath'
import { drawn, wordsCut } from './drawn'
import LessonPageView from './LessonPageView.vue'
import { provideLessonPlayback, useLessonPlayback } from './useLessonPlayback'

/**
 * A page of a lesson as a picture: as it stands at `position`, laid out at its size on the board and scaled to fit, still
 * and not to be used. `still` is how far into that step it is, its end unless told otherwise. It is drawn once it comes
 * near the window, and then says whether words on it are cut off: a part of the page holds more than it shows. `lesson`
 * holds that page alone.
 */
const props = withDefaults(defineProps<{ lesson: LearnerLesson; position: LessonPosition; still?: number; mediaUrl: (media: string) => string }>(), { still: 1 })
const emit = defineEmits<{ drawn: [cut: boolean] }>()

const playback = useLessonPlayback(toRef(() => props.lesson), { audio: () => undefined, start: props.position, still: props.still })
provideLessonPlayback(playback)
provideLessonMacros(() => props.lesson.macros)

const host = useTemplateRef<HTMLElement>('host')
const { width } = useElementSize(host)
const near = useElementVisibility(host, { once: true, rootMargin: '600px' })
const size = computed(() => ({ width: `${lessonFrame.width}px`, height: `${lessonFrame.height}px`, transform: `scale(${width.value / lessonFrame.width})` }))

const picture = useTemplateRef<HTMLElement>('picture')
const gone = new AbortController()
onScopeDispose(() => gone.abort())
watch(picture, async element => {
  if (!element) return
  await drawn(element, gone.signal)
  if (!gone.signal.aborted) emit('drawn', wordsCut(element))
}, { once: true })
</script>

<template>
  <div ref="host" class="relative overflow-hidden rounded-lg bg-board" :style="{ aspectRatio: lessonPageRatio }" inert>
    <div v-if="near" ref="picture" class="lesson-picture absolute top-0 left-0 origin-top-left" :style="size">
      <LessonPageView class="size-full rounded-none!" v-bind="textLanguage(lesson.lang)" :page="lesson.pages[0]!" :board="playback.board.value" :selected="[]" :media-url="mediaUrl" />
    </div>
  </div>
</template>

<style scoped>
/* A picture shows how the step ends, not how it is drawn in. */
.lesson-picture :deep(*), .lesson-picture :deep(*)::after { animation: none !important; transition: none !important; }
</style>
