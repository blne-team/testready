<script setup lang="ts">
import { computed, ref, useId, watch } from 'vue'
import type { CatalogVersion } from '@testready/shared'
import { useRequestTask } from '@/app/useRequestTask'
import { useI18nStore } from '@/i18n/store'
import { Button } from '@/ui/components/button'
import { Checkbox } from '@/ui/components/checkbox'
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel, FieldLegend, FieldSet } from '@/ui/components/field'
import { NativeSelect, NativeSelectOption } from '@/ui/components/native-select'
import MarkdownText from '@/ui/MarkdownText.vue'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import { authoring } from './api'
import { practiceEditionKey, practiceEditionStale } from './lecturePractice'

const props = defineProps<{
  learningId: string; editions: readonly (CatalogVersion & { title: string })[]; readonly?: boolean
  edition: CatalogVersion | null; selected: readonly string[]; limit: number; single?: boolean
}>()
const emit = defineEmits<{
  edition: [edition: CatalogVersion | null]; toggle: [question: { id: string; stem: string }, checked: boolean]
}>()
const i18n = useI18nStore()
const id = useId()
const { busy, message, run } = useRequestTask()
const questions = ref<{ id: string; stem: string }[]>([])
const stale = computed(() => practiceEditionStale(props.edition, props.editions))
const editionKey = computed(() => props.edition ? practiceEditionKey(props.edition) : '')
let loadedEdition = ''

function loadQuestions(edition: CatalogVersion) {
  questions.value = []
  loadedEdition = practiceEditionKey(edition)
  return run(async signal => {
    const result = await authoring.questions(props.learningId, edition, signal)
    if (!signal.aborted && editionKey.value === loadedEdition) questions.value = result.questions
  })
}

watch([editionKey, busy], ([key, running]) => {
  if (!key) {
    questions.value = []
    loadedEdition = ''
    message.value = null
  } else if (!running && props.edition && !stale.value && loadedEdition !== key) {
    void loadQuestions(props.edition)
  }
}, { immediate: true })

function selectEdition(value: unknown) {
  const edition = props.editions.find(item => practiceEditionKey(item) === value)
  emit('edition', edition ? { slug: edition.slug, version: edition.version } : null)
}
</script>

<template>
  <FieldGroup>
    <Field :data-invalid="stale || undefined">
      <FieldLabel :for="id + '-set'">{{ i18n.t(single ? 'lectureQuestionBank' : 'lecturePracticeSet') }}</FieldLabel>
      <NativeSelect :id="id + '-set'" :model-value="editionKey" :disabled="readonly || busy" @update:model-value="selectEdition">
        <NativeSelectOption value="">{{ i18n.t(single ? 'lectureSelectQuestionBank' : 'lectureNoPracticeSet') }}</NativeSelectOption>
        <NativeSelectOption v-if="edition && stale" :value="editionKey">{{ edition.slug }} · {{ edition.version }}</NativeSelectOption>
        <NativeSelectOption v-for="bank in editions" :key="practiceEditionKey(bank)" :value="practiceEditionKey(bank)">{{ bank.title }}</NativeSelectOption>
      </NativeSelect>
      <FieldError v-if="stale">{{ i18n.t('lecturePracticeChanged') }}</FieldError>
      <FieldDescription v-else-if="!editions.length">{{ i18n.t('lecturePracticeNone') }}</FieldDescription>
    </Field>
    <WorkspaceNotice v-if="message" tone="error" :text="i18n.t(message)">
      <Button v-if="edition" type="button" size="sm" variant="outline" @click="loadQuestions(edition)">{{ i18n.t('savedRetry') }}</Button>
    </WorkspaceNotice>
    <FieldSet v-if="edition && !stale && !busy && questions.length">
      <FieldLegend variant="label">{{ i18n.t(single ? 'lectureChooseQuestion' : 'lectureQuestionLinks') }}</FieldLegend>
      <FieldDescription v-if="!single">{{ i18n.t('lectureQuestionHelp') }}</FieldDescription>
      <div class="max-h-80 divide-y overflow-y-auto rounded-md border">
        <Field v-for="question in questions" :key="question.id" orientation="horizontal" class="items-start p-3">
          <input v-if="single" :id="`${id}-q-${question.id}`" type="radio" :name="id" :checked="selected.includes(question.id)"
            class="mt-1 size-4 shrink-0 accent-primary" :disabled="readonly" @change="emit('toggle', question, true)" />
          <Checkbox v-else :id="`${id}-q-${question.id}`" :model-value="selected.includes(question.id)"
            :disabled="readonly || (!selected.includes(question.id) && selected.length >= limit)" class="mt-1"
            @update:model-value="checked => emit('toggle', question, checked === true)" />
          <FieldLabel :for="`${id}-q-${question.id}`" class="block min-w-0 font-normal"><MarkdownText :text="question.stem" v-bind="i18n.content" /></FieldLabel>
        </Field>
      </div>
    </FieldSet>
    <p v-else-if="edition && busy" class="text-sm text-muted-foreground" role="status">{{ i18n.t('managerLoading') }}</p>
    <p v-else-if="edition && !stale && !message" class="text-sm text-muted-foreground">{{ i18n.t('lectureNoBankQuestions') }}</p>
  </FieldGroup>
</template>
