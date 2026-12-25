<script setup lang="ts">
import { computed, defineAsyncComponent, useTemplateRef } from 'vue'
import { useElementVisibility } from '@vueuse/core'
import type { LecturePicture } from '@testready/shared'
import { useRead } from '@/app/requests/data'
import { domainIcons as domain } from '@/ui/domainIcons'
import { lectureMedia, studyApi } from '../studyApi'

/**
 * A lecture's board, which is its picture wherever it is named: read once it comes near the window, and a blank board
 * until then, for a lecture that does not open and where there is none. What draws a lesson is large, so the page around it
 * does not wait for it. It is only a picture: the lecture's title
 * stands beside it. `given` is one the page read with the rest of it.
 */
const props = defineProps<{ lecture: string | null; given?: LecturePicture }>()
const LessonPicture = defineAsyncComponent(() => import('@/lesson/player/LessonPicture.vue'))
const near = useElementVisibility(useTemplateRef<HTMLElement>('board'), { once: true, rootMargin: '600px' })
const { value: read } = useRead(() => near.value && props.lecture !== null && !props.given ? studyApi.picture(props.lecture) : null)
const picture = computed(() => props.given ?? read.value)
</script>

<template>
  <div ref="board" class="grid aspect-16/10 place-items-center overflow-hidden rounded-lg bg-board" aria-hidden="true">
    <LessonPicture v-if="picture" :key="picture.lecture" class="w-full" :lesson="picture.lesson" :position="picture.position" :media-url="media => lectureMedia(picture!.lecture, media)" />
    <slot v-else><domain.lecture class="size-6 text-board-muted" /></slot>
  </div>
</template>
