<script setup lang="ts">
import { computed, useId, watch } from 'vue'
import type { CatalogVersion } from '@testready/shared'
import { useRequestTask } from '@/app/useRequestTask'
import { useI18nStore } from '@/i18n/store'
import { Badge } from '@/ui/components/badge'
import { Button } from '@/ui/components/button'
import { Checkbox } from '@/ui/components/checkbox'
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel, FieldLegend, FieldSet } from '@/ui/components/field'
import { NativeSelect, NativeSelectOption } from '@/ui/components/native-select'
import { RadioGroup, RadioGroupItem } from '@/ui/components/radio-group'
import MarkdownText from '@/ui/MarkdownText.vue'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import { practiceEditionKey, practiceEditionStale } from './lecturePractice'
import type { BankQuestion, BankQuestions } from './useBankQuestions'

const props = defineProps<{
  bank: BankQuestions; editions: readonly (CatalogVersion & { title: string })[]; readonly?: boolean
  edition: CatalogVersion | null; selected: readonly string[]; limit: number; single?: boolean
  /** Questions of the set the lecture already asks as quiz cards; they are marked and listed after the others. */
  quizzed?: readonly string[]
}>()
const emit = defineEmits<{
  edition: [edition: CatalogVersion | null]; toggle: [question: BankQuestion, checked: boolean]
}>()
const i18n = useI18nStore()
const id = useId()
const { busy, message, run } = useRequestTask()
const stale = computed(() => practiceEditionStale(props.edition, props.editions))
const editionKey = computed(() => props.edition ? practiceEditionKey(props.edition) : '')
const questions = computed(() => props.edition && !stale.value ? props.bank.loaded(props.edition) ?? [] : [])
const quizzed = computed(() => new Set(props.quizzed))
const listed = computed(() => [...questions.value.filter(question => !quizzed.value.has(question.id)),
  ...questions.value.filter(question => quizzed.value.has(question.id))])
let requested = ''

const loadQuestions = (edition: CatalogVersion) => run(async () => { await props.bank.load(edition) }, 'lectureQuestionsLoadError')

// Opening the picker on a set loads it, or retries it when it failed before; a set already loaded is shown at once.
watch([editionKey, busy], ([key, running]) => {
  if (!key) {
    requested = ''
    message.value = null
  } else if (!running && requested !== key && props.edition && !stale.value) {
    requested = key
    if (!props.bank.loaded(props.edition)) void loadQuestions(props.edition)
  }
}, { immediate: true })

function choose(value: unknown) {
  const question = questions.value.find(entry => entry.id === value)
  if (question) emit('toggle', question, true)
}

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
      <RadioGroup v-if="single" :model-value="selected[0]" :disabled="readonly" class="max-h-80 gap-0 divide-y overflow-y-auto rounded-md border"
        @update:model-value="choose">
        <Field v-for="question in listed" :key="question.id" orientation="horizontal" class="items-start p-3">
          <RadioGroupItem :id="`${id}-q-${question.id}`" :value="question.id" class="mt-1" />
          <FieldLabel :for="`${id}-q-${question.id}`" class="block min-w-0 font-normal">
            <MarkdownText :text="question.stem" v-bind="i18n.content" />
          </FieldLabel>
        </Field>
      </RadioGroup>
      <div v-else class="max-h-80 divide-y overflow-y-auto rounded-md border">
        <Field v-for="question in listed" :key="question.id" orientation="horizontal" class="items-start p-3">
          <Checkbox :id="`${id}-q-${question.id}`" :model-value="selected.includes(question.id)"
            :disabled="readonly || (!selected.includes(question.id) && selected.length >= limit)" class="mt-1"
            @update:model-value="checked => emit('toggle', question, checked === true)" />
          <FieldLabel :for="`${id}-q-${question.id}`" class="block min-w-0 font-normal">
            <MarkdownText :text="question.stem" v-bind="i18n.content" />
            <Badge v-if="quizzed.has(question.id)" variant="outline" class="mt-1 font-normal text-muted-foreground">{{ i18n.t('lectureQuestionQuizzed') }}</Badge>
          </FieldLabel>
        </Field>
      </div>
    </FieldSet>
    <p v-else-if="edition && busy" class="text-sm text-muted-foreground" role="status">{{ i18n.t('managerLoading') }}</p>
    <p v-else-if="edition && !stale && !message" class="text-sm text-muted-foreground">{{ i18n.t('lectureNoBankQuestions') }}</p>
  </FieldGroup>
</template>
