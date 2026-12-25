<script setup lang="ts">
import { Lock } from '@lucide/vue'
import type { Course } from '@testready/shared'
import { useI18nStore } from '@/i18n/store'
import ContentName from '@/ui/text/ContentName.vue'
import ProgressBar from '@/ui/notices/ProgressBar.vue'
import { Badge } from '@/ui/components/badge'
import CourseCounts from './CourseCounts.vue'
import HomeToggle from './HomeToggle.vue'
import LectureBoard from '../lectures/LectureBoard.vue'

/**
 * A course among others: its board, what it is, how much is in it and how much of it opens; or, on the person's own Home
 * (`own`), how far they are in it. The whole card leads to it.
 */
defineProps<{ course: Course; own?: boolean }>()
const i18n = useI18nStore()
</script>

<template>
  <article class="group relative grid content-start gap-3 rounded-xl has-[a:focus-visible]:ring-3 has-[a:focus-visible]:ring-ring/50">
    <LectureBoard :lecture="course.cover" class="transition-[filter] group-hover:brightness-110" :class="course.opens === 'none' && 'opacity-60'"><Lock v-if="course.opens === 'none'" class="size-6 text-board-muted" /></LectureBoard>
    <div class="grid gap-1.5">
      <h3 class="font-semibold wrap-anywhere">
        <RouterLink class="after:absolute after:inset-0 after:rounded-xl focus-visible:outline-none" :to="{ name: 'course', params: { courseId: course.id } }"><ContentName>{{ course.title }}</ContentName></RouterLink>
      </h3>
      <template v-if="own && course.counts.lectures">
        <ProgressBar :value="course.completed" :max="course.counts.lectures" :label="i18n.t('learningProgress')" />
        <p class="text-sm text-muted-foreground tabular-nums">{{ i18n.t('learningLectureCount', { done: course.completed }, course.counts.lectures) }}</p>
      </template>
      <template v-else>
        <p v-if="course.summary" class="line-clamp-3 text-sm text-muted-foreground wrap-anywhere"><ContentName>{{ course.summary }}</ContentName></p>
        <CourseCounts class="text-sm" :counts="course.counts" />
      </template>
      <slot />
      <div class="flex flex-wrap items-center gap-2 pt-1">
        <!-- Above the link that covers the card. -->
        <HomeToggle v-if="course.opens !== 'none'" class="relative" :course="course" />
        <Badge v-if="course.opens !== 'whole'" :variant="course.opens === 'none' ? 'outline' : 'secondary'">{{ i18n.t(course.opens === 'none' ? 'courseLocked' : 'coursePart') }}</Badge>
      </div>
    </div>
  </article>
</template>
