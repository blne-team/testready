<script setup lang="ts">
import { computed } from 'vue'
import type { StudyDay } from '@testready/shared'
import PageSection from '@/ui/page/PageSection.vue'
import { useI18nStore } from '@/i18n/store'

/** What the learner did on each of their last days, today last: the questions they answered as bars, and all of it in words. */
const props = defineProps<{ week: StudyDay[] }>()
const i18n = useI18nStore()
const most = computed(() => Math.max(1, ...props.week.map(day => day.answers)))
const lectures = (count: number) => i18n.t('weekLectures', count)
const days = computed(() => props.week.map((day, index) => {
  const date = new Date()
  date.setDate(date.getDate() - (props.week.length - 1 - index))
  const did = [day.lectures && lectures(day.lectures), day.answers && i18n.t('catalogQuestionCount', day.answers)].filter(Boolean).join(', ')
  return {
    ...day, key: date.getDate(), today: index === props.week.length - 1, short: i18n.d(date, { weekday: 'short' }), said: `${i18n.d(date, { weekday: 'long' })}: ${did || i18n.t('weekNothing')}`,
    height: `${100 * day.answers / most.value}%`,
  }
}))
const total = (of: keyof StudyDay) => props.week.reduce((sum, day) => sum + day[of], 0)
</script>

<template>
  <PageSection :title="i18n.t('weekTitle')">
    <ul class="grid grid-cols-7 gap-1.5">
      <li v-for="day in days" :key="day.key">
        <span class="sr-only">{{ day.said }}</span>
        <span class="grid justify-items-center gap-1 text-xs text-muted-foreground" :class="day.today && 'font-semibold text-foreground'" aria-hidden="true">
          <span class="flex h-20 w-full max-w-9 flex-col items-center justify-end gap-0.5">
            <span v-if="day.answers" class="tabular-nums">{{ i18n.n(day.answers) }}</span>
            <span class="week-bar w-full shrink rounded-t-sm bg-primary" :class="day.answers + day.lectures > 0 && 'min-h-1'" :style="{ height: day.height }" />
          </span>
          <span class="w-full max-w-9 border-t pt-1 text-center">{{ day.short }}</span>
        </span>
      </li>
    </ul>
    <p class="text-sm text-muted-foreground tabular-nums">
      {{ lectures(total('lectures')) }} · {{ i18n.t('weekAnswers', { correct: total('correct') }, total('answers')) }}
    </p>
  </PageSection>
</template>

<style scoped>
.week-bar { transform-origin: bottom; animation: week-bar 0.28s var(--ease-out-strong) backwards; }
@keyframes week-bar { from { transform: scaleY(0); } }
</style>
