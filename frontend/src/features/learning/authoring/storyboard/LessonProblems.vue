<script setup lang="ts">
import { TriangleAlert } from '@lucide/vue'
import type { LessonProblem } from '@testready/shared'
import { useI18nStore } from '@/i18n/store'
import { lessonCheckText } from './lessonChecks'

/** What the checks find on a page or in a step, each with the ids of the objects it is about. */
defineProps<{ problems: readonly LessonProblem[] }>()
const i18n = useI18nStore()
</script>

<template>
  <ul v-if="problems.length" class="grid gap-1.5 text-sm">
    <li v-for="(problem, index) in problems" :key="index" class="flex items-start gap-2">
      <TriangleAlert class="mt-0.5 size-4 shrink-0 text-primary" aria-hidden="true" />
      <span class="min-w-0 wrap-anywhere">
        {{ i18n.t(lessonCheckText[problem.code]) }}
        <code v-if="problem.objects.length" class="text-xs text-muted-foreground" dir="ltr">{{ problem.objects.join(', ') }}</code>
      </span>
    </li>
  </ul>
</template>
