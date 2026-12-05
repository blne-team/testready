<script setup lang="ts">
import { computed } from 'vue'
import { ArrowRight } from '@lucide/vue'
import { useI18nStore } from '@/i18n/store'
import MarkdownText from '@/ui/MarkdownText.vue'
import { Button } from '@/ui/components/button'
import { Progress } from '@/ui/components/progress'
import LearningCheckpointResults from './LearningCheckpointResults.vue'
import { syllabusLectures } from './outline'
import { useLearningOverview } from './learningContext'
import { lectureRoute } from './routes'

const overview = useLearningOverview()
const i18n = useI18nStore()
const completed = computed(() => overview.value.lectures.filter(lecture => lecture.completed).length)
const next = computed(() => syllabusLectures(overview.value.modules, overview.value.lectures).find(lecture => !lecture.completed))
const quizzes = computed(() => overview.value.lectures.reduce((count, lecture) => count + lecture.quizzes, 0))
const correct = computed(() => overview.value.lectures.reduce((count, lecture) => count + lecture.quizzesCorrect, 0))
</script>

<template>
  <div class="grid max-w-3xl gap-8">
    <header class="grid justify-items-start gap-3">
      <h1 class="text-3xl font-semibold tracking-tight wrap-anywhere" v-bind="i18n.content">{{ overview.title }}</h1>
      <MarkdownText v-if="overview.description" :text="overview.description" class="max-w-prose" v-bind="i18n.content" />
      <div v-if="next" class="flex flex-wrap items-center gap-3">
        <Button as-child>
          <RouterLink :to="lectureRoute(overview.id, next.id)">
            {{ i18n.t(completed || correct || overview.attempts.length ? 'lectureContinue' : 'learningStart') }}
            <ArrowRight class="rtl:rotate-180" aria-hidden="true" />
          </RouterLink>
        </Button>
        <span class="text-sm text-muted-foreground wrap-anywhere" v-bind="i18n.content">{{ next.title }}</span>
      </div>
    </header>
    <section class="grid gap-3 border-t pt-5">
      <h2 class="text-lg font-semibold">{{ i18n.t('learningProgress') }}</h2>
      <div class="grid gap-2">
        <p class="text-sm">{{ i18n.t('learningLectureCount', { done: completed, total: overview.lectures.length }) }}</p>
        <Progress v-if="overview.lectures.length" class="max-w-sm" :model-value="100 * completed / overview.lectures.length" :aria-label="i18n.t('learningProgress')" />
      </div>
      <p v-if="quizzes" class="text-sm">{{ i18n.t('learningQuizzesCorrect', { done: correct, total: quizzes }) }}</p>
    </section>
    <LearningCheckpointResults recent />
  </div>
</template>
