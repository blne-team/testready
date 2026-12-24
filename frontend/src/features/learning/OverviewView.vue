<script setup lang="ts">
import { computed, ref } from 'vue'
import { ArrowRight } from '@lucide/vue'
import type { PaidContent } from '@testready/shared'
import { useI18nStore } from '@/i18n/store'
import BackLink from '@/ui/BackLink.vue'
import MarkdownText from '@/ui/MarkdownText.vue'
import PaidContentDialog from '@/ui/PaidContentDialog.vue'
import { Button } from '@/ui/components/button'
import ProgressBar from '@/ui/ProgressBar.vue'
import CheckpointResults from './CheckpointResults.vue'
import { useLearning } from './learningContext'
import { syllabusModules } from './outline'
import SyllabusTable from './SyllabusTable.vue'
import ContentName from '@/ui/ContentName.vue'

/** A learning's front page: what to study next, how far the learner is, its syllabus and how their checkpoints went. */
const { overview } = useLearning()
const i18n = useI18nStore()
/** The paid content the learner opened, whose dialog is open. */
const paid = ref<PaidContent | null>(null)
const completed = computed(() => overview.value.lectures.filter(lecture => lecture.completed).length)
const next = computed(() => syllabusModules(overview.value.modules, overview.value.lectures).flatMap(module => module.lectures).find(lecture => !lecture.completed))
const begun = computed(() => overview.value.lectures.some(lecture => lecture.started || lecture.completed))
</script>

<template>
  <div class="mx-auto grid max-w-3xl gap-8">
    <header class="grid justify-items-start gap-4">
      <BackLink :to="{ name: 'learnings' }" :label="i18n.t('learningPlural')" />
      <div class="grid gap-2">
        <p class="text-sm text-muted-foreground"><template v-if="overview.owned">{{ i18n.t('learningMadeByYou') }}</template><ContentName v-else>{{ overview.collectionTitle }}</ContentName></p>
        <h1 class="text-3xl font-semibold tracking-tight wrap-anywhere"><ContentName>{{ overview.title }}</ContentName></h1>
      </div>
      <MarkdownText v-if="overview.description" :text="overview.description" class="max-w-prose" v-bind="i18n.content" />
      <div v-if="next" class="flex flex-wrap items-center gap-3">
        <Button size="lg" as-child>
          <RouterLink :to="{ name: 'lecture', params: { lectureId: next.id } }">{{ i18n.t(begun ? 'lectureContinue' : 'learningStart') }}<ArrowRight class="rtl:rotate-180" aria-hidden="true" /></RouterLink>
        </Button>
        <span class="text-sm text-muted-foreground wrap-anywhere"><ContentName>{{ next.title }}</ContentName></span>
      </div>
      <div v-if="overview.lectures.length" class="grid w-full max-w-sm gap-2">
        <ProgressBar :value="completed" :max="overview.lectures.length" :label="i18n.t('learningProgress')" />
        <p class="text-sm text-muted-foreground tabular-nums">{{ i18n.t('learningLectureCount', { done: completed }, overview.lectures.length) }}</p>
      </div>
    </header>
    <section class="grid gap-4" aria-labelledby="learning-outline">
      <div class="flex flex-wrap items-center justify-between gap-3">
        <h2 id="learning-outline" class="text-lg font-semibold">{{ i18n.t('learningOutline') }}</h2>
        <Button variant="outline" size="sm" class="pointer-coarse:h-11" as-child><RouterLink :to="{ name: 'learning-mistakes' }">{{ i18n.t('learningMistakesTitle') }}</RouterLink></Button>
      </div>
      <SyllabusTable :overview="overview" @paid="content => paid = content" />
    </section>
    <CheckpointResults v-if="overview.attempts.length" :overview="overview" />
    <PaidContentDialog v-model="paid" />
  </div>
</template>
