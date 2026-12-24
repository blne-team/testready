<script setup lang="ts">
import { defineAsyncComponent } from 'vue'
import type { LecturePicture } from '@testready/shared'
import { domainIcons as domain } from '@/ui/domainIcons'
import { lectureMedia } from './studyApi'

/**
 * A lecture's board, which is its picture wherever it is named; a blank board until it is read, and for a lecture that has
 * none to show. What draws a lesson is large, so the page around it does not wait for it. It is only a picture: the
 * lecture's title stands beside it.
 */
defineProps<{ picture?: LecturePicture | null }>()
const LessonPicture = defineAsyncComponent(() => import('./lesson/LessonPicture.vue'))
</script>

<template>
  <div class="grid aspect-16/10 place-items-center overflow-hidden rounded-lg bg-board" aria-hidden="true">
    <LessonPicture v-if="picture" class="w-full" :lesson="picture.lesson" :position="picture.position" :media-url="media => lectureMedia(picture!.lecture, media)" />
    <slot v-else><domain.lecture class="size-6 text-board-muted" /></slot>
  </div>
</template>
