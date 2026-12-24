<script setup lang="ts">
import { computed, ref } from 'vue'
import { framePosition, learnerLesson, type LessonDocument, type StoryboardFrame } from '@testready/shared'
import { authorPosition } from '../lesson/authorPosition'
import LessonPicture from '../lesson/LessonPicture.vue'

/** One frame of a lesson's storyboard, with red around it when words on its page are cut off. `lesson` holds the frame's page alone. */
const props = defineProps<{ lesson: LessonDocument; frame: StoryboardFrame; mediaUrl: (media: string) => string }>()
const emit = defineEmits<{ drawn: [cut: boolean] }>()
const shown = computed(() => learnerLesson(props.lesson))
const cut = ref(false)
function onDrawn(isCut: boolean) {
  cut.value = isCut
  emit('drawn', isCut)
}
</script>

<template>
  <LessonPicture class="border" :class="{ 'outline-3 outline-destructive': cut }" :lesson="shown" :position="authorPosition(lesson, frame.applied)" :still="framePosition(frame)" :media-url="mediaUrl" @drawn="onDrawn" />
</template>
