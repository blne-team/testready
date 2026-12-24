<script setup lang="ts">
import { computed, onScopeDispose, ref, useTemplateRef, watch } from 'vue'
import { useElementSize, useElementVisibility } from '@vueuse/core'
import { framePosition, learnerLesson, lessonFrame, lessonPageRatio, type LessonDocument, type StoryboardFrame } from '@testready/shared'
import { textLanguage } from '../objects/language'
import { provideLessonMacros } from '../objects/lessonMath'
import { authorPosition } from './authorPosition'
import { drawn, wordsCut } from './drawn'
import LessonPageView from './LessonPageView.vue'
import { provideLessonPlayback, useLessonPlayback } from './useLessonPlayback'

/**
 * One frame of a lesson's storyboard: the page as learners see it at that moment, laid out at its size on the board and
 * scaled to fit, still and not to be used. It is drawn once it comes near the window. Red around it says that words on
 * the page are cut off: a part of the page holds more than it shows. `lesson` holds the frame's page alone.
 */
const props = defineProps<{ lesson: LessonDocument; frame: StoryboardFrame; mediaUrl: (media: string) => string }>()
const emit = defineEmits<{ drawn: [cut: boolean] }>()

const shown = computed(() => learnerLesson(props.lesson))
const playback = useLessonPlayback(shown, { audio: () => undefined, start: authorPosition(props.lesson, props.frame.applied), still: framePosition(props.frame) })
provideLessonPlayback(playback)
provideLessonMacros(() => props.lesson.macros)

const host = useTemplateRef<HTMLElement>('host')
const { width } = useElementSize(host)
const near = useElementVisibility(host, { once: true, rootMargin: '600px' })
const size = computed(() => ({ width: `${lessonFrame.width}px`, height: `${lessonFrame.height}px`, transform: `scale(${width.value / lessonFrame.width})` }))

const cut = ref(false)
const picture = useTemplateRef<HTMLElement>('picture')
const gone = new AbortController()
onScopeDispose(() => gone.abort())
watch(picture, async element => {
  if (!element) return
  await drawn(element, gone.signal)
  if (gone.signal.aborted) return
  cut.value = wordsCut(element)
  emit('drawn', cut.value)
}, { once: true })
</script>

<template>
  <div ref="host" class="relative overflow-hidden rounded-lg border" :class="{ 'outline-3 outline-destructive': cut }" :style="{ aspectRatio: lessonPageRatio }" inert>
    <div v-if="near" ref="picture" class="lesson-picture absolute top-0 left-0 origin-top-left" :style="size">
      <LessonPageView class="size-full" v-bind="textLanguage(lesson.lang)" :page="shown.pages[0]!" :board="playback.board.value" :selected="[]" :media-url="mediaUrl" />
    </div>
  </div>
</template>

<style scoped>
/* A picture shows how the step ends, not how it is drawn in. */
.lesson-picture :deep(*), .lesson-picture :deep(*)::after { animation: none !important; transition: none !important; }
</style>
