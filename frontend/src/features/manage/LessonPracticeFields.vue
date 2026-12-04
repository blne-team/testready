<script setup lang="ts">
import { computed, onMounted, ref, useId } from 'vue'
import type { CatalogVersion, LessonInput } from '@testready/shared'
import { useManagerTask } from '@/app/useManagerTask'
import { useI18nStore } from '@/i18n/store'
import { Checkbox } from '@/ui/components/checkbox'
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel, FieldLegend, FieldSet } from '@/ui/components/field'
import { NativeSelect, NativeSelectOption } from '@/ui/components/native-select'
import { ScrollArea } from '@/ui/components/scroll-area'
import MarkdownText from '@/ui/MarkdownText.vue'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import { manager } from './api'
import { practiceEditionKey, practiceEditionStale } from './lessonPractice'

/** The practice set a lesson links to, and the questions whose tutor help draws on this lesson's sources. */
const props = defineProps<{ collectionId: string; editions: readonly (CatalogVersion & { title: string })[]; readonly: boolean }>()
const emit = defineEmits<{ denied: [] }>()
const practice = defineModel<LessonInput['practice']>({ required: true })
const i18n = useI18nStore()
const id = useId()
const { busy, message, run } = useManagerTask(() => emit('denied'))
const questions = ref<{ id: string; stem: string }[]>([])
const stale = computed(() => practiceEditionStale(practice.value, props.editions))

function loadQuestions(edition: CatalogVersion) {
  questions.value = []
  return run(async signal => {
    const result = await manager(signal).lessonQuestions(props.collectionId, edition)
    if (!signal.aborted) questions.value = result.questions
  })
}

onMounted(() => {
  if (practice.value) void loadQuestions(practice.value)
})

function selectEdition(value: unknown) {
  const edition = props.editions.find(item => practiceEditionKey(item) === value)
  practice.value = edition ? { slug: edition.slug, version: edition.version, locale: edition.locale, questionIds: [] } : null
  questions.value = []
  if (edition) void loadQuestions(edition)
}

function toggleQuestion(questionId: string, checked: boolean | 'indeterminate') {
  if (!practice.value) return
  const ids = practice.value.questionIds.filter(item => item !== questionId)
  practice.value.questionIds = checked === true ? [...ids, questionId] : ids
}
</script>

<template>
  <FieldGroup>
    <Field :data-invalid="stale || undefined">
      <FieldLabel :for="id + '-set'">{{ i18n.t('lessonPracticeSet') }}</FieldLabel>
      <NativeSelect :id="id + '-set'" :model-value="practice ? practiceEditionKey(practice) : ''" :disabled="readonly" @update:model-value="selectEdition">
        <NativeSelectOption value="">{{ i18n.t('lessonNoPracticeSet') }}</NativeSelectOption>
        <NativeSelectOption v-if="practice && stale" :value="practiceEditionKey(practice)">{{ practice.slug }} · {{ practice.version }}</NativeSelectOption>
        <NativeSelectOption v-for="edition in editions" :key="practiceEditionKey(edition)" :value="practiceEditionKey(edition)">{{ edition.title }}</NativeSelectOption>
      </NativeSelect>
      <FieldError v-if="stale">{{ i18n.t('lessonPracticeChanged') }}</FieldError>
      <FieldDescription v-else-if="!editions.length">{{ i18n.t('lessonPracticeNone') }}</FieldDescription>
    </Field>
    <WorkspaceNotice v-if="message" tone="error" :text="i18n.t(message)" />
    <FieldSet v-if="practice && questions.length">
      <FieldLegend variant="label">{{ i18n.t('lessonQuestionLinks') }}</FieldLegend>
      <FieldDescription>{{ i18n.t('lessonQuestionHelp') }}</FieldDescription>
      <ScrollArea class="max-h-80 rounded-md border">
        <div class="grid divide-y">
          <Field v-for="question in questions" :key="question.id" orientation="horizontal" class="items-start p-3">
            <Checkbox :id="`${id}-q-${question.id}`" :model-value="practice.questionIds.includes(question.id)" :disabled="readonly" class="mt-1"
              @update:model-value="checked => toggleQuestion(question.id, checked)" />
            <FieldLabel :for="`${id}-q-${question.id}`" class="block min-w-0 font-normal"><MarkdownText :text="question.stem" /></FieldLabel>
          </Field>
        </div>
      </ScrollArea>
    </FieldSet>
    <p v-else-if="practice && busy" class="text-sm text-muted-foreground" role="status">{{ i18n.t('managerLoading') }}</p>
  </FieldGroup>
</template>
