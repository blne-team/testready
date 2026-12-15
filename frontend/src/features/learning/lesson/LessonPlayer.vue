<script setup lang="ts">
import LessonSubtitles from './LessonSubtitles.vue'
import LessonTimeline from './LessonTimeline.vue'
import type { LessonPlayback } from './useLessonPlayback'

/**
 * The lesson's player as a page shows it: the lesson's subtitles in a band of fixed height above its controls, so they
 * never cover the lesson. The board positions the player alongside its input and measures both together.
 * A taught page contains its own arrow keys so the lecture and its player can coexist.
 */
defineProps<{ playback: LessonPlayback; lang: string; floating?: boolean; contained?: boolean }>()
</script>

<template>
  <div class="flex flex-col items-center" :class="{ 'gap-2': floating }">
    <LessonSubtitles v-if="contained || playback.step.value || playback.failed.value" class="pointer-events-none" :class="floating ? 'max-w-3xl' : 'px-2 py-1'" :playback="playback" :lang="lang" />
    <LessonTimeline class="pointer-events-auto" :class="floating && 'max-w-3xl'" :playback="playback" :floating="floating" :contained="contained">
      <slot />
    </LessonTimeline>
  </div>
</template>
