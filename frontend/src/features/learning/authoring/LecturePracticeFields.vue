<script setup lang="ts">
import { computed, useId, watch } from 'vue'
import { learningLimits, type CatalogVersion, type LectureInput } from '@testready/shared'
import { useRequestTask } from '@/app/useRequestTask'
import { useI18nStore } from '@/i18n/store'
import { Button } from '@/ui/components/button'
import { Checkbox } from '@/ui/components/checkbox'
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel, FieldLegend, FieldSet } from '@/ui/components/field'
import { NativeSelect, NativeSelectOption } from '@/ui/components/native-select'
import MarkdownText from '@/ui/MarkdownText.vue'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import { practiceEditionKey, practiceEditionStale } from './lecturePractice'
import type { BankQuestions } from './useBankQuestions'

/**
 * A lecture's practice checkpoint: one release of a practice set and the questions of it the checkpoint asks, at most
 * `learningLimits.questions`. Choosing a set loads its questions once; another set starts with none chosen.
 */
const props = defineProps<{ bank: BankQuestions; editions: readonly (CatalogVersion & { title: string })[]; readonly?: boolean }>()
const practice = defineModel<LectureInput['practice']>({ required: true })
const edition = computed(() => practice.value)
const selected = computed(() => practice.value?.questionIds ?? [])
const limit = learningLimits.questions
const i18n = useI18nStore()
const id = useId()
const { busy, message, run } = useRequestTask()
const stale = computed(() => practiceEditionStale(edition.value, props.editions))
const editionKey = computed(() => edition.value ? practiceEditionKey(edition.value) : '')
const questions = computed(() => edition.value && !stale.value ? props.bank.loaded(edition.value) ?? [] : [])
let requested = ''

const loadQuestions = (edition: CatalogVersion) => run(async () => { await props.bank.load(edition) }, 'lectureQuestionsLoadError')

// Opening the picker on a set loads it, or retries it when it failed before; a set already loaded is shown at once.
watch([editionKey, busy], ([key, running]) => {
  if (!key) {
    requested = ''
    message.value = null
  } else if (!running && requested !== key && edition.value && !stale.value) {
    requested = key
    if (!props.bank.loaded(edition.value)) void loadQuestions(edition.value)
  }
}, { immediate: true })

function selectEdition(value: unknown) {
  const chosen = props.editions.find(item => practiceEditionKey(item) === value)
  practice.value = chosen ? { slug: chosen.slug, version: chosen.version, questionIds: [] } : null
}

function toggleQuestion(id: string, checked: boolean) {
  if (!practice.value) return
  const ids = practice.value.questionIds.filter(entry => entry !== id)
  practice.value.questionIds = checked ? [...ids, id] : ids
}
</script>

<template>
  <FieldGroup>
    <Field :data-invalid="stale || undefined">
      <FieldLabel :for="id + '-set'">{{ i18n.t('lecturePracticeSet') }}</FieldLabel>
      <NativeSelect :id="id + '-set'" :model-value="editionKey" :disabled="readonly || busy" @update:model-value="selectEdition">
        <NativeSelectOption value="">{{ i18n.t('lectureNoPracticeSet') }}</NativeSelectOption>
        <NativeSelectOption v-if="edition && stale" :value="editionKey">{{ edition.slug }} · {{ edition.version }}</NativeSelectOption>
        <NativeSelectOption v-for="bank in editions" :key="practiceEditionKey(bank)" :value="practiceEditionKey(bank)">{{ bank.title }}</NativeSelectOption>
      </NativeSelect>
      <FieldError v-if="stale">{{ i18n.t('lecturePracticeChanged') }}</FieldError>
      <FieldDescription v-else-if="!editions.length">{{ i18n.t('lecturePracticeNone') }}</FieldDescription>
    </Field>
    <WorkspaceNotice v-if="message" tone="error" :text="i18n.t(message)">
      <Button v-if="edition" type="button" size="sm" variant="outline" @click="loadQuestions(edition)">{{ i18n.t('commonRetry') }}</Button>
    </WorkspaceNotice>
    <FieldSet v-if="edition && !stale && !busy && questions.length">
      <FieldLegend variant="label">{{ i18n.t('lectureQuestionLinks') }}</FieldLegend>
      <FieldDescription>{{ i18n.t('lectureQuestionHelp') }}</FieldDescription>
      <div class="max-h-80 divide-y overflow-y-auto rounded-md border">
        <Field v-for="question in questions" :key="question.id" orientation="horizontal" class="items-start p-3">
          <Checkbox :id="`${id}-q-${question.id}`" :model-value="selected.includes(question.id)"
            :disabled="readonly || (!selected.includes(question.id) && selected.length >= limit)" class="mt-1"
            @update:model-value="checked => toggleQuestion(question.id, checked === true)" />
          <FieldLabel :for="`${id}-q-${question.id}`" class="block min-w-0 font-normal">
            <MarkdownText :text="question.prompt" v-bind="i18n.content" />
          </FieldLabel>
        </Field>
      </div>
    </FieldSet>
    <p v-else-if="edition && busy" class="text-sm text-muted-foreground" role="status">{{ i18n.t('commonLoading') }}</p>
    <p v-else-if="edition && !stale && !message" class="text-sm text-muted-foreground">{{ i18n.t('lectureNoBankQuestions') }}</p>
  </FieldGroup>
</template>
