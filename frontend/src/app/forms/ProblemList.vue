<script setup lang="ts">
import type { RouteLocationRaw } from 'vue-router'
import type { Problem } from '@testready/shared'
import type { CountKey, TextKey } from '@/i18n/messages'
import { useI18nStore } from '@/i18n/store'
import ContentName from '@/ui/text/ContentName.vue'
import { Alert, AlertDescription, AlertTitle } from '@/ui/components/alert'

/** What keeps drafts from going live, each with the way to where it is put right. */
defineProps<{ problems: readonly Problem[] }>()
const i18n = useI18nStore()
const said = { no_questions: 'problemNoQuestions', set_not_released: 'problemSetNotPublished', no_lesson: 'problemNoLesson' } as const satisfies Record<Exclude<Problem['code'], 'narration_missing'>, TextKey>
const words = ({ code, count = 0 }: Problem) => code === 'narration_missing' ? i18n.t('problemNarration' satisfies CountKey, { n: i18n.n(count) }, count) : i18n.t(said[code])
const placeOf = ({ item: { kind, id } }: Problem): RouteLocationRaw | null => kind === 'set' ? { name: 'teach-set', params: { setId: id } } : kind === 'lecture' ? { name: 'teach-lecture', params: { lectureId: id } } : null
</script>

<template>
  <Alert>
    <AlertTitle>{{ i18n.t('problemsTitle') }}</AlertTitle>
    <AlertDescription>
      <ul class="grid gap-1">
        <li v-for="problem in problems" :key="problem.code + problem.item.id">
          <component :is="placeOf(problem) ? 'RouterLink' : 'span'" :to="placeOf(problem) ?? undefined" :class="placeOf(problem) && 'underline underline-offset-4'"><ContentName>{{ problem.item.title }}</ContentName></component>: {{ words(problem) }}
        </li>
      </ul>
    </AlertDescription>
  </Alert>
</template>
