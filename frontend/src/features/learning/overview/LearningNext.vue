<script setup lang="ts">
import { computed } from 'vue'
import { ArrowRight } from '@lucide/vue'
import type { LearningOverview } from '@testready/shared'
import { useI18nStore } from '@/i18n/store'
import ContentName from '@/ui/text/ContentName.vue'
import ProgressBar from '@/ui/notices/ProgressBar.vue'
import { Button } from '@/ui/components/button'
import { nextLecture } from './outline'

/** What to study next in a learning, and how far the learner is. */
const props = defineProps<{ overview: LearningOverview }>()
const i18n = useI18nStore()
const completed = computed(() => props.overview.lectures.filter(lecture => lecture.completed).length)
const next = computed(() => nextLecture(props.overview))
const begun = computed(() => props.overview.lectures.some(lecture => lecture.started || lecture.completed))
</script>

<template>
  <div v-if="next" class="flex flex-wrap items-center gap-3">
    <Button size="lg" as-child>
      <RouterLink :to="{ name: 'lecture', params: { learningId: overview.id, lectureId: next.id } }">{{ i18n.t(begun ? 'lectureContinue' : 'learningStart') }}<ArrowRight class="rtl:rotate-180" aria-hidden="true" /></RouterLink>
    </Button>
    <span class="text-sm text-muted-foreground wrap-anywhere"><ContentName>{{ next.title }}</ContentName></span>
  </div>
  <div v-if="overview.lectures.length" class="grid w-full max-w-sm gap-2">
    <ProgressBar :value="completed" :max="overview.lectures.length" :label="i18n.t('learningProgress')" />
    <p class="text-sm text-muted-foreground tabular-nums">{{ i18n.t('learningLectureCount', { done: completed }, overview.lectures.length) }}</p>
  </div>
</template>
