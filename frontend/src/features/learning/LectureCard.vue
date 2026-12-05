<script setup lang="ts">
import { ref } from 'vue'
import { ExternalLink } from '@lucide/vue'
import type { LearningLecture } from '@testready/shared'
import MarkdownText from '@/ui/MarkdownText.vue'
import LectureMediaPlayer from './LectureMediaPlayer.vue'
import { useI18nStore } from '@/i18n/store'
import { learning } from './api'

/** The lecture as a reading card on its board: objectives, recording and links. */
defineProps<{ lecture: LearningLecture; canAsk: boolean; asking: boolean }>()
const emit = defineEmits<{ ask: [timeMs: number]; play: [] }>()
const i18n = useI18nStore()
const player = ref<InstanceType<typeof LectureMediaPlayer>>()

defineExpose({ seek: (timeMs: number) => player.value?.seek(timeMs), pause: () => player.value?.pause() })
</script>

<template>
  <article class="flex max-h-(--board-card-height) w-(--board-card-width) flex-col overflow-hidden rounded-xl border bg-card text-card-foreground shadow-sm">
    <div class="min-h-0 flex-1 touch-pan-y overflow-y-auto overscroll-contain px-5 py-5 select-text sm:px-8 sm:py-7" data-board-scroll>
      <header v-bind="i18n.content">
        <h2 class="text-2xl font-bold tracking-tight wrap-anywhere sm:text-3xl">{{ lecture.title }}</h2>
      </header>
      <LectureMediaPlayer v-if="lecture.media" ref="player" :media="lecture.media" :title="lecture.title"
        :can-ask="canAsk && !asking"
        :src="learning.media(lecture.learningId, lecture.id, lecture.media.id, lecture.revision)"
        @ask="emit('ask', $event)" @play="emit('play')" />
      <section v-if="lecture.objectives" class="mt-5 space-y-2">
        <h2 class="font-semibold">{{ i18n.t('lectureObjectives') }}</h2>
        <div v-bind="i18n.content"><MarkdownText :text="lecture.objectives" /></div>
      </section>
      <section v-if="lecture.links.length" class="mt-6">
        <h2 class="mb-2 font-semibold">{{ i18n.t('lectureLinks') }}</h2>
        <ul class="grid gap-1.5">
          <li v-for="link in lecture.links" :key="link.url + link.title">
            <a :href="link.url" target="_blank" rel="noopener noreferrer" class="inline-flex items-center gap-1 text-primary underline underline-offset-2" v-bind="i18n.content">
              {{ link.title }}<ExternalLink class="size-3.5" aria-hidden="true" />
            </a>
          </li>
        </ul>
      </section>
    </div>
  </article>
</template>
