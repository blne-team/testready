<script setup lang="ts">
import { ref } from 'vue'
import { ArrowRight, CircleCheck, ExternalLink, ListChecks } from '@lucide/vue'
import type { LearningLesson } from '@testready/shared'
import LessonText from '@/ui/LessonText.vue'
import LessonMediaPlayer from '@/ui/LessonMediaPlayer.vue'
import { Button } from '@/ui/components/button'
import { useI18nStore } from '@/i18n/store'
import { learning } from './api'
import type { OutlineLesson } from './outline'
import { lessonRoute } from './routes'

/** The lesson as a reading card on its board: text, recording, links, and the way on to practice and the next lesson. */
defineProps<{ lesson: LearningLesson; next?: OutlineLesson; canAsk: boolean; asking: boolean; practising: boolean; saving: boolean }>()
const emit = defineEmits<{ ask: [timeMs: number]; practise: []; complete: []; play: [] }>()
const i18n = useI18nStore()
const player = ref<InstanceType<typeof LessonMediaPlayer>>()

defineExpose({ seek: (timeMs: number) => player.value?.seek(timeMs), pause: () => player.value?.pause() })
</script>

<template>
  <article class="flex max-h-(--board-card-height) w-(--board-card-width) flex-col overflow-hidden rounded-xl border bg-card text-card-foreground shadow-sm">
    <div class="min-h-0 flex-1 touch-pan-y overflow-y-auto overscroll-contain px-5 py-5 select-text sm:px-8 sm:py-7" data-board-scroll>
      <header :lang="lesson.locale" dir="auto">
        <p class="text-sm text-muted-foreground">{{ lesson.collectionTitle }}</p>
        <h1 class="mt-1 text-2xl font-bold tracking-tight wrap-anywhere sm:text-3xl">{{ lesson.title }}</h1>
      </header>
      <LessonMediaPlayer v-if="lesson.media" ref="player" :media="lesson.media" :title="lesson.title" :locale="lesson.locale"
        :can-ask="canAsk && !asking" :can-practise="!!lesson.practice" :practising="practising"
        :src="learning.media(lesson.id, lesson.media.id, lesson.revision)"
        @ask="emit('ask', $event)" @play="emit('play')" @practise="emit('practise')" />
      <div :lang="lesson.locale" dir="auto"><LessonText :objectives="lesson.objectives" :body="lesson.body" /></div>
      <section v-if="lesson.links.length" class="mt-6">
        <h2 class="mb-2 font-semibold">{{ i18n.t('lessonLinks') }}</h2>
        <ul class="grid gap-1.5">
          <li v-for="link in lesson.links" :key="link.url + link.title">
            <a :href="link.url" target="_blank" rel="noopener noreferrer" class="inline-flex items-center gap-1 text-primary underline underline-offset-2">
              {{ link.title }}<ExternalLink class="size-3.5" aria-hidden="true" />
            </a>
          </li>
        </ul>
      </section>
      <footer class="mt-8 flex flex-wrap items-center gap-2 border-t pt-4">
        <Button v-if="lesson.practice" :disabled="practising" @click="emit('practise')">
          <ListChecks aria-hidden="true" />{{ i18n.t('lessonPractise') }}
        </Button>
        <Button variant="outline" :disabled="saving" :aria-pressed="lesson.completed" @click="emit('complete')">
          <CircleCheck :class="{ 'text-primary': lesson.completed }" aria-hidden="true" />{{ i18n.t(lesson.completed ? 'lessonCompleted' : 'lessonMarkComplete') }}
        </Button>
        <Button v-if="next" variant="ghost" as-child class="ms-auto max-w-full">
          <RouterLink :to="lessonRoute(next.id)">
            <span class="truncate">{{ i18n.t('lessonNextNamed', { title: next.title }) }}</span><ArrowRight class="rtl:rotate-180" aria-hidden="true" />
          </RouterLink>
        </Button>
      </footer>
    </div>
  </article>
</template>
