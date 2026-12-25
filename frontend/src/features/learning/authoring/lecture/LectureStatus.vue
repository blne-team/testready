<script setup lang="ts">
import { computed } from 'vue'
import { Check, CircleDashed, TriangleAlert } from '@lucide/vue'
import { lessonSteps, type LectureDraft, type LessonDocument, type LessonProblem } from '@testready/shared'
import { useI18nStore } from '@/i18n/store'
import PageSection from '@/ui/page/PageSection.vue'
import ProgressBar from '@/ui/notices/ProgressBar.vue'
import WorkspaceNotice from '@/ui/notices/WorkspaceNotice.vue'
import { Button } from '@/ui/components/button'
import type { Narration } from './useNarration'

/** What a lecture has and what it still lacks, each with the way to it. */
const props = defineProps<{ lecture: LectureDraft; lesson: LessonDocument; problems: readonly LessonProblem[]; narration: Narration; canEdit: boolean; canNarrate: boolean; publishes: boolean }>()
const emit = defineEmits<{ show: [page: string]; details: [] }>()
const i18n = useI18nStore()
const { total, done, missing, estimated, busy, message, prepare, stop } = props.narration
const toLookAt = computed(() => props.lesson.pages.flatMap((page, index) => props.problems.some(problem => problem.page === page.id) ? [{ id: page.id, n: index + 1 }] : []))
const asked = computed(() => props.lecture.practice?.questionIds.length ?? 0)
</script>

<template>
  <PageSection :title="i18n.t('lectureStands')">
    <ul class="divide-y rounded-xl border bg-background text-sm">
      <li class="flex gap-3 p-3">
        <Check class="mt-0.5 size-4 shrink-0 text-primary" aria-hidden="true" />
        <span>{{ i18n.t('lessonSummary', { pages: i18n.n(lesson.pages.length), steps: i18n.n(lessonSteps(lesson).length) }) }}</span>
      </li>
      <li class="flex gap-3 p-3">
        <component :is="problems.length ? TriangleAlert : Check" class="mt-0.5 size-4 shrink-0 text-primary" aria-hidden="true" />
        <div class="grid min-w-0 gap-2">
          <span>{{ problems.length ? i18n.t('lessonToCheck', { n: i18n.n(problems.length) }, problems.length) : i18n.t('lessonChecksClear') }}</span>
          <span v-if="toLookAt.length" class="flex flex-wrap gap-1.5">
            <Button v-for="page in toLookAt" :key="page.id" type="button" variant="outline" size="sm" class="pointer-coarse:h-11" @click="emit('show', page.id)">{{ i18n.t('materialPage', { n: i18n.n(page.n) }) }}</Button>
          </span>
        </div>
      </li>
      <li v-if="total" class="flex gap-3 p-3">
        <component :is="missing ? CircleDashed : Check" class="mt-0.5 size-4 shrink-0" :class="missing ? 'text-muted-foreground' : 'text-primary'" aria-hidden="true" />
        <div class="grid min-w-0 flex-1 gap-2">
          <span role="status">{{ missing ? i18n.t('lessonNarrationStatus', { done: i18n.n(done), n: i18n.n(total) }, total) : i18n.t('lectureNarrationReady') }}</span>
          <template v-if="missing">
            <span v-if="publishes" class="text-muted-foreground">{{ i18n.t('lectureNeedsVoice') }}</span>
            <ProgressBar :value="done" :max="total" :label="i18n.t('lectureNarration')" />
            <WorkspaceNotice v-if="message" tone="error" :text="i18n.t(message)" />
            <Button v-if="canNarrate && busy" type="button" variant="outline" size="sm" class="justify-self-start pointer-coarse:h-11" @click="stop">{{ i18n.t('workspaceTutorStop') }}</Button>
            <Button v-else-if="canNarrate" type="button" size="sm" class="justify-self-start pointer-coarse:h-11" @click="prepare">{{ i18n.t('lectureNarrationPrepare') }}</Button>
            <span v-else-if="publishes" class="text-muted-foreground">{{ i18n.t('lecturePublishNeedsNarration') }}</span>
            <span v-if="busy" class="text-muted-foreground">{{ i18n.t('narrationStay') }}</span>
          </template>
          <span v-if="estimated" class="text-muted-foreground">{{ i18n.t('lessonTimingEstimated') }}</span>
        </div>
      </li>
      <li v-for="part in [{ has: !!lecture.objectives.trim(), yes: i18n.t('lectureHasObjectives'), no: i18n.t('lectureNoObjectives') }, { has: !!asked, yes: i18n.t('lectureAsks', { n: i18n.n(asked) }, asked), no: i18n.t('lectureAsksNothing') }]" :key="part.no" class="flex gap-3 p-3">
        <component :is="part.has ? Check : CircleDashed" class="mt-0.5 size-4 shrink-0" :class="part.has ? 'text-primary' : 'text-muted-foreground'" aria-hidden="true" />
        <div class="grid min-w-0 gap-1">
          <span>{{ part.has ? part.yes : part.no }}</span>
          <Button v-if="!part.has && canEdit" type="button" variant="link" size="sm" class="h-auto min-h-6 justify-self-start p-0 pointer-coarse:min-h-11" @click="emit('details')">{{ i18n.t('lectureAddIt') }}</Button>
        </div>
      </li>
    </ul>
  </PageSection>
</template>
