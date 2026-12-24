<script setup lang="ts">
import { computed, defineAsyncComponent, useTemplateRef, watch } from 'vue'
import { useElementVisibility } from '@vueuse/core'
import { domainIcons as domain } from '@/ui/domainIcons'
import { useLecturePictures } from './lecturePictures'
import { lectureMedia } from './studyApi'

/**
 * A lecture's board, which is its picture wherever it is named: read once it comes near the window, and a blank board
 * until then, for a lecture that does not open and where there is none. What draws a lesson is large, so the page around it
 * does not wait for it. It is only a picture: the lecture's title stands beside it.
 */
const props = defineProps<{ lecture: string | null }>()
const LessonPicture = defineAsyncComponent(() => import('./lesson/LessonPicture.vue'))
const { pictures, want } = useLecturePictures()
const picture = computed(() => props.lecture === null ? undefined : pictures.get(props.lecture))
const near = useElementVisibility(useTemplateRef<HTMLElement>('board'), { once: true, rootMargin: '600px' })
watch([near, () => props.lecture], ([is, lecture]) => { if (is && lecture !== null) want(lecture) })
</script>

<template>
  <div ref="board" class="grid aspect-16/10 place-items-center overflow-hidden rounded-lg bg-board" aria-hidden="true">
    <LessonPicture v-if="picture" :key="picture.lecture" class="w-full" :lesson="picture.lesson" :position="picture.position" :media-url="media => lectureMedia(picture!.lecture, media)" />
    <slot v-else><domain.lecture class="size-6 text-board-muted" /></slot>
  </div>
</template>
