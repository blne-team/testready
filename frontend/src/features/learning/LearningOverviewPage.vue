<script setup lang="ts">
import { computed, ref } from 'vue'
import { ArrowRight, Check, ChevronRight, Plus } from '@lucide/vue'
import { useI18nStore } from '@/i18n/store'
import MarkdownText from '@/ui/MarkdownText.vue'
import { Button } from '@/ui/components/button'
import { Progress } from '@/ui/components/progress'
import LearningCheckpointResults from './LearningCheckpointResults.vue'
import LectureSyllabusStatus from './LectureSyllabusStatus.vue'
import NewBoardDialog from './NewBoardDialog.vue'
import { latestCompletedCheckpoints } from './checkpointResults'
import { syllabusModules } from './outline'
import { useLearningAccess, useLearningOverview } from './learningContext'
import { boardRoute, lectureRoute } from './routes'
import { domainIcons as domain } from '@/ui/domainIcons'

const overview = useLearningOverview()
const { canUseBoards } = useLearningAccess()
const i18n = useI18nStore()
const namingBoard = ref(false)
const modules = computed(() => syllabusModules(overview.value.modules, overview.value.lectures))
const checkpoints = computed(() => latestCompletedCheckpoints(overview.value.attempts))
const completed = computed(() => overview.value.lectures.filter(lecture => lecture.completed).length)
const next = computed(() => modules.value.flatMap(module => module.lectures).find(lecture => !lecture.completed))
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
    <section class="grid gap-4 border-t pt-5 md:hidden">
      <h2 class="text-lg font-semibold">{{ i18n.t('learningOutline') }}</h2>
      <p v-if="!modules.length" class="text-sm text-muted-foreground">{{ i18n.t('learningOutlineEmpty') }}</p>
      <div v-for="module in modules" :key="module.id" class="grid gap-2">
        <h3 class="text-sm font-semibold wrap-anywhere" v-bind="i18n.content">{{ module.title }}</h3>
        <ul v-if="module.lectures.length" class="divide-y rounded-lg border">
          <li v-for="lecture in module.lectures" :key="lecture.id">
            <RouterLink :to="lectureRoute(overview.id, lecture.id)"
              class="flex min-h-11 items-center gap-3 rounded-md px-3 py-2 text-sm hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring">
              <Check v-if="lecture.completed" class="size-4 shrink-0 text-primary" role="img" :aria-label="i18n.t('lectureCompleted')" />
              <domain.lecture v-else class="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
              <span class="min-w-0 flex-1">
                <span class="block font-medium wrap-anywhere" v-bind="i18n.content">{{ lecture.title }}</span>
                <LectureSyllabusStatus :lecture="lecture" :checkpoint="checkpoints.get(lecture.id)" />
              </span>
              <ChevronRight class="size-4 shrink-0 text-muted-foreground rtl:rotate-180" aria-hidden="true" />
            </RouterLink>
          </li>
        </ul>
      </div>
    </section>
    <section class="grid gap-3 border-t pt-5">
      <h2 class="text-lg font-semibold">{{ i18n.t('learningProgress') }}</h2>
      <div class="grid gap-2">
        <p class="text-sm">{{ i18n.t('learningLectureCount', { done: completed, total: overview.lectures.length }) }}</p>
        <Progress v-if="overview.lectures.length" class="max-w-sm" :model-value="100 * completed / overview.lectures.length" :aria-label="i18n.t('learningProgress')" />
      </div>
      <p v-if="quizzes" class="text-sm">{{ i18n.t('learningQuizzesCorrect', { done: correct, total: quizzes }) }}</p>
    </section>
    <LearningCheckpointResults recent />
    <section v-if="canUseBoards" class="grid gap-3 border-t pt-5 md:hidden">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <h2 class="text-lg font-semibold">{{ i18n.t('learningBoards') }}</h2>
        <Button size="sm" variant="outline" class="pointer-coarse:h-11" @click="namingBoard = true"><Plus aria-hidden="true" />{{ i18n.t('boardNew') }}</Button>
      </div>
      <p v-if="!overview.boards.length" class="text-sm text-muted-foreground">{{ i18n.t('boardEmpty') }}</p>
      <ul v-else class="divide-y rounded-lg border">
        <li v-for="board in overview.boards" :key="board.id">
          <RouterLink :to="boardRoute(overview.id, board.id)"
            class="flex min-h-11 items-center gap-3 rounded-md px-3 py-2 text-sm hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring">
            <domain.board class="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
            <span class="min-w-0 wrap-anywhere" dir="auto">{{ board.title }}</span>
          </RouterLink>
        </li>
      </ul>
      <NewBoardDialog v-model:open="namingBoard" :learning-id="overview.id" />
    </section>
  </div>
</template>
