<script setup lang="ts">
import { computed, onMounted, ref, shallowRef } from 'vue'
import { stepWords, storyboard, storyboardLimits, type LessonViewRead } from '@testready/shared'
import { useRequestTask } from '@/app/requests/useRequestTask'
import { useI18nStore } from '@/i18n/store'
import WorkspaceNotice from '@/ui/notices/WorkspaceNotice.vue'
import { lessonView } from '../../api'
import StoryboardPicture from './StoryboardPicture.vue'
import { textLanguage } from '@/lesson/objects/language'

/**
 * The page the site's own browser takes a picture of for an agent (the MCP `view_page`, `mcp/lesson-view.ts`): some
 * frames of one draft page's storyboard, each under its number, step id and narration. It reads what the browser's
 * ticket admits and nothing else. `data-lesson-view` turns `ready` once every frame is drawn, and the picture is taken.
 */
const i18n = useI18nStore()
const { message, run } = useRequestTask()
const read = shallowRef<LessonViewRead>()
const drawn = ref(0)
const frames = computed(() => {
  if (!read.value) return []
  const { lesson, from } = read.value
  return storyboard(lesson).slice(from, from + storyboardLimits.frames).map((frame, index) =>
    ({ frame, number: from + index + 1, words: stepWords(lesson.pages[0]!.steps[frame.applied - 1]!) }))
})
const ready = computed(() => frames.value.length > 0 && drawn.value === frames.value.length)

onMounted(() => run(async signal => {
  read.value = await lessonView.read(signal)
}, 'lessonViewMissing'))
</script>

<template>
  <WorkspaceNotice v-if="message" :text="i18n.t(message)" tone="error" />
  <ol v-else-if="read" :data-lesson-view="ready ? 'ready' : 'drawing'" class="grid content-start gap-4 bg-background p-4" :class="{ 'grid-cols-2': frames.length > 1 }">
    <li v-for="{ frame, number, words } in frames" :key="number" class="grid content-start gap-2">
      <StoryboardPicture :lesson="read.lesson" :frame="frame" :media-url="lessonView.media" @drawn="drawn++" />
      <p class="line-clamp-3 text-base">
        <strong>{{ number }}</strong> <code dir="ltr">{{ frame.step }}</code>
        <template v-if="frame.moment === 'middle'"> · {{ i18n.t('storyboardHalfway') }}</template>
        <span class="ms-2 text-muted-foreground" v-bind="textLanguage(read.lesson.lang)">{{ words }}</span>
      </p>
    </li>
  </ol>
</template>
