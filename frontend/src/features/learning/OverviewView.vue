<script setup lang="ts">
import { computed, ref } from 'vue'
import { ArrowRight } from '@lucide/vue'
import type { PaidContent } from '@testready/shared'
import PageFrame from '@/ui/PageFrame.vue'
import PageSection from '@/ui/PageSection.vue'
import { useI18nStore } from '@/i18n/store'
import MarkdownText from '@/ui/MarkdownText.vue'
import PaidContentDialog from '@/ui/PaidContentDialog.vue'
import { Button } from '@/ui/components/button'
import ProgressBar from '@/ui/ProgressBar.vue'
import CheckpointResults from './CheckpointResults.vue'
import { useLearning } from './learningContext'
import { syllabusModules } from './outline'
import MistakesPanel from './MistakesPanel.vue'
import LearningPath from './path/LearningPath.vue'
import ContentName from '@/ui/ContentName.vue'

/** A learning's front page: what to study next, how far the learner is on its path, what they got wrong and how their checkpoints went. */
const { overview } = useLearning()
const i18n = useI18nStore()
/** The paid content the learner opened, whose dialog is open. */
const paid = ref<PaidContent | null>(null)
const completed = computed(() => overview.value.lectures.filter(lecture => lecture.completed).length)
const next = computed(() => syllabusModules(overview.value.modules, overview.value.lectures).flatMap(module => module.lectures).find(lecture => !lecture.completed))
const begun = computed(() => overview.value.lectures.some(lecture => lecture.started || lecture.completed))
</script>

<template>
  <PageFrame :trail="[{ to: { name: 'learnings' }, label: i18n.t('learningPlural') }]" :title="overview.title" content>
    <template #above><template v-if="overview.owned">{{ i18n.t('learningMadeByYou') }}</template><ContentName v-else>{{ overview.collectionTitle }}</ContentName></template>
    <template #below>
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
    </template>
    <div class="grid items-start gap-8 lg:grid-cols-[minmax(0,1fr)_17rem]">
      <!-- Before the path, which can be long, wherever they do not stand side by side. -->
      <MistakesPanel class="lg:sticky lg:top-6 lg:col-start-2" :learning-id="overview.id" :count="overview.mistakes" />
      <div class="grid min-w-0 gap-8 lg:col-start-1 lg:row-start-1">
        <PageSection :title="i18n.t('learningPath')">
          <LearningPath :overview="overview" :here="next?.id" @paid="paid = overview.paid" />
        </PageSection>
        <CheckpointResults v-if="overview.attempts.length" :overview="overview" />
      </div>
    </div>
    <PaidContentDialog v-model="paid" />
  </PageFrame>
</template>
