<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type { RouteLocationRaw } from 'vue-router'
import { ChevronLeft, ChevronRight, CircleAlert, Image } from '@lucide/vue'
import { practiceSetLimits, type Question } from '@testready/shared'
import { useI18nStore } from '@/i18n/store'
import ListRow from '@/ui/lists/ListRow.vue'
import RowList from '@/ui/lists/RowList.vue'
import { Button } from '@/ui/components/button'
import { Input } from '@/ui/components/input'
import { interactionLabel } from '@/ui/question/itemLabels'
import { issuesOf } from './questionDraft'

/** A set's questions in order, a page at a time, found by their text. The page with the `open` one shows as it opens or moves. */
const props = defineProps<{ questions: readonly Question[]; open?: string; to: (question: Question) => RouteLocationRaw }>()
const i18n = useI18nStore()
const wanted = ref('')
const page = ref(1)
const lower = (text: string) => text.toLocaleLowerCase(i18n.contentLocale)
const rows = computed(() => {
  const words = lower(wanted.value.trim())
  return props.questions.map((question, index) => ({ question, index })).filter(({ question }) => !words || lower(question.item.prompt).includes(words))
})
const pages = computed(() => Math.max(1, Math.ceil(rows.value.length / practiceSetLimits.editorPage)))
const shown = computed(() => rows.value.slice((page.value - 1) * practiceSetLimits.editorPage, page.value * practiceSetLimits.editorPage))
watch(pages, count => { page.value = Math.min(page.value, count) })
watch(wanted, () => { page.value = 1 })
// Where it is among all questions, so that a filter being typed does not lead away from the first match.
watch(() => props.questions.findIndex(({ id }) => id === props.open), () => {
  const at = rows.value.findIndex(({ question }) => question.id === props.open)
  if (at >= 0) page.value = Math.floor(at / practiceSetLimits.editorPage) + 1
}, { immediate: true })
</script>

<template>
  <div class="grid gap-3">
    <Input v-if="questions.length > 1" v-model="wanted" type="search" class="pointer-coarse:h-11" :aria-label="i18n.t('practiceSetFilter')" :placeholder="i18n.t('practiceSetFilter')" @keydown.enter.prevent />
    <RowList v-if="shown.length">
      <!-- A question that moves is followed to its place; what a filter leaves out simply goes. -->
      <TransitionGroup :move-class="wanted ? 'transition-none' : 'transition duration-200 ease-out-strong'">
        <li v-for="{ question, index } in shown" :key="question.id" class="bg-background">
          <ListRow :to="to(question)" :current="question.id === open">
            <template #media><span class="min-w-6 text-end text-sm tabular-nums" :class="question.id !== open && 'text-muted-foreground'">{{ i18n.n(index + 1) }}</span></template>
            <bdi v-if="question.item.prompt.trim()" v-bind="i18n.content" class="line-clamp-2">{{ question.item.prompt }}</bdi>
            <template v-else>{{ i18n.t('practiceSetBlankQuestion') }}</template>
            <template #detail>{{ i18n.t(interactionLabel(question.item)) }}</template>
            <template #end>
              <span v-if="question.image" :title="i18n.t('practiceSetQuestionHasImage')"><Image class="size-4" aria-hidden="true" /><span class="sr-only">{{ i18n.t('practiceSetQuestionHasImage') }}</span></span>
              <span v-if="issuesOf(question).length" :title="i18n.t('practiceSetIncompleteQuestion')"><CircleAlert class="size-4 text-destructive" aria-hidden="true" /><span class="sr-only">{{ i18n.t('practiceSetIncompleteQuestion') }}</span></span>
            </template>
          </ListRow>
        </li>
      </TransitionGroup>
    </RowList>
    <p v-else class="py-2 text-sm text-muted-foreground" role="status">{{ i18n.t('practiceSetNoMatches') }}</p>
    <nav v-if="pages > 1" class="flex items-center justify-between gap-2" :aria-label="i18n.t('practiceSetQuestions')">
      <Button variant="outline" size="icon" type="button" class="pointer-coarse:size-11" :disabled="page <= 1" :aria-label="i18n.t('practiceSetPreviousPage')" @click="page--"><ChevronLeft class="rtl:rotate-180" aria-hidden="true" /></Button>
      <span class="text-sm tabular-nums text-muted-foreground" aria-live="polite">{{ i18n.t('practiceSetPage', { page, total: pages }) }}</span>
      <Button variant="outline" size="icon" type="button" class="pointer-coarse:size-11" :disabled="page >= pages" :aria-label="i18n.t('practiceSetNextPage')" @click="page++"><ChevronRight class="rtl:rotate-180" aria-hidden="true" /></Button>
    </nav>
  </div>
</template>
