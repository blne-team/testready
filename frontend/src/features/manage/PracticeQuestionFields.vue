<script setup lang="ts">
import { computed, useId } from 'vue'
import { Minus, Plus } from '@lucide/vue'
import { itemLimits, optionLetters as letters, type Item, type Question } from '@testready/shared'
import { useI18nStore } from '@/i18n/store'
import type { TextKey } from '@/i18n/messages'
import { Button } from '@/ui/components/button'
import { Checkbox } from '@/ui/components/checkbox'
import { Field, FieldError, FieldGroup, FieldLabel, FieldLegend, FieldSet } from '@/ui/components/field'
import { Input } from '@/ui/components/input'
import { NativeSelect, NativeSelectOption } from '@/ui/components/native-select'
import { RadioGroup, RadioGroupItem } from '@/ui/components/radio-group'
import { Textarea } from '@/ui/components/textarea'
import QuestionImageField from './QuestionImageField.vue'

/**
 * One question of a practice set draft, an item (`v-model:question`; every change is a new question): what it asks
 * (choose one, choose several, fill in blanks, or a written answer), its prompt and image, the options with the correct
 * ones and each option's feedback, each blank's accepted answers, or the reference a written answer is judged against,
 * and a hint and worked explanation. After a save attempt (`showErrors`), empty required fields are marked invalid.
 */
const props = defineProps<{ collectionId: string; disabled: boolean; showErrors: boolean }>()
const question = defineModel<Question>('question', { required: true })
const emit = defineEmits<{ uploading: [busy: boolean] }>()
const i18n = useI18nStore()
const id = useId()

type Interaction = Item['interaction']
type Form = 'single' | 'multiple' | 'textEntry' | 'extendedText'
const forms: { value: Form; label: TextKey }[] = [
  { value: 'single', label: 'typeSingle' }, { value: 'multiple', label: 'typeMulti' },
  { value: 'textEntry', label: 'typeFillBlank' }, { value: 'extendedText', label: 'typeShortAnswer' },
]
const item = computed(() => question.value.item)
const interaction = computed(() => item.value.interaction)
const form = computed<Form>(() => interaction.value.kind === 'choice' ? interaction.value.multiple ? 'multiple' : 'single' : interaction.value.kind)
const options = computed(() => interaction.value.kind === 'choice' ? interaction.value.options : [])
const blanks = computed(() => interaction.value.kind === 'textEntry' ? interaction.value.blanks : [])

const update = (patch: Partial<Item>) => { question.value = { ...question.value, item: { ...item.value, ...patch } } }
const setInteraction = (next: Interaction) => update({ interaction: next })
const optional = (value: string | number) => String(value) || undefined
/** An option with an id no other option of the question has: the first free letter. */
const newOption = (taken: readonly { id: string }[], text = '', correct = false) =>
  ({ id: letters.map(letter => letter.toLowerCase()).find(letter => !taken.some(option => option.id === letter))!, text, correct })

const invalid = computed(() => ({
  prompt: props.showErrors && !item.value.prompt.trim(),
  options: options.value.map(option => props.showErrors && !option.text.trim()),
  correct: props.showErrors && interaction.value.kind === 'choice' && !options.value.some(option => option.correct),
  blanks: blanks.value.map(blank => props.showErrors && !blank.accepted.some(answer => answer.trim())),
  reference: props.showErrors && interaction.value.kind === 'extendedText' && !interaction.value.reference.trim(),
}))

/** Changes what the question asks, keeping its options between choose one and choose several. */
function setForm(value: unknown) {
  const next = forms.find(entry => entry.value === value)?.value
  if (!next || next === form.value) return
  if (next === 'single' || next === 'multiple') {
    const kept = options.value.length ? options.value : [newOption([], '', true), newOption([{ id: 'a' }])]
    const correct = kept.findIndex(option => option.correct)
    setInteraction({ kind: 'choice', multiple: next === 'multiple',
      options: next === 'single' ? kept.map((option, index) => ({ ...option, correct: index === Math.max(correct, 0) })) : kept })
  } else if (next === 'textEntry') setInteraction({ kind: 'textEntry', blanks: [{ accepted: [''] }] })
  else setInteraction({ kind: 'extendedText', reference: '' })
}

function setOptions(next: Extract<Interaction, { kind: 'choice' }>['options']) {
  if (interaction.value.kind === 'choice') setInteraction({ ...interaction.value, options: next })
}
const editOption = (index: number, patch: Partial<Extract<Interaction, { kind: 'choice' }>['options'][number]>) =>
  setOptions(options.value.map((option, at) => at === index ? { ...option, ...patch } : option))
const markCorrect = (index: number, correct: boolean) => setOptions(options.value.map((option, at) =>
  form.value === 'single' ? { ...option, correct: at === index } : at === index ? { ...option, correct } : option))
const correctGroup = computed(() => form.value === 'single' ? {
  modelValue: options.value.find(option => option.correct)?.id ?? '', 'aria-label': i18n.t('managerAnswer'),
  'onUpdate:modelValue': (value: unknown) => markCorrect(options.value.findIndex(option => option.id === value), true),
} : {})

function setBlanks(next: { accepted: string[] }[]) {
  setInteraction({ kind: 'textEntry', blanks: next })
}
</script>

<template>
  <FieldGroup>
    <Field class="sm:max-w-64">
      <FieldLabel :for="id + '-form'">{{ i18n.t('tableType') }}</FieldLabel>
      <NativeSelect :id="id + '-form'" :model-value="form" @update:model-value="setForm">
        <NativeSelectOption v-for="entry in forms" :key="entry.value" :value="entry.value">{{ i18n.t(entry.label) }}</NativeSelectOption>
      </NativeSelect>
    </Field>
    <Field :data-invalid="invalid.prompt || undefined">
      <FieldLabel :for="id + '-prompt'">{{ i18n.t('managerPrompt') }}</FieldLabel>
      <Textarea :id="id + '-prompt'" :model-value="item.prompt" v-bind="i18n.content" rows="3" :maxlength="itemLimits.promptChars"
        @update:model-value="prompt => update({ prompt: String(prompt) })"
        :aria-invalid="invalid.prompt" :aria-describedby="invalid.prompt ? id + '-prompt-error' : undefined" />
      <FieldError v-if="invalid.prompt" :id="id + '-prompt-error'">{{ i18n.t('contentFieldRequired') }}</FieldError>
    </Field>
    <QuestionImageField :model-value="question.image" :collection-id="collectionId" :disabled="disabled"
      @update:model-value="image => question = { ...question, image }" @uploading="emit('uploading', $event)" />

    <FieldSet v-if="interaction.kind === 'choice'" :data-invalid="invalid.correct || undefined"
      :aria-describedby="invalid.correct ? id + '-correct-error' : undefined">
      <FieldLegend variant="label">{{ i18n.t('practiceOptions') }}</FieldLegend>
      <!-- A choose-one's correct option is one radio group across the options. -->
      <component :is="form === 'single' ? RadioGroup : 'div'" class="grid gap-4" v-bind="correctGroup">
        <div v-for="(option, index) in options" :key="option.id" class="grid gap-2 rounded-lg border p-3 sm:grid-cols-[minmax(0,1fr)_auto]">
          <Field :data-invalid="invalid.options[index] || undefined">
            <FieldLabel :for="`${id}-option-${index}`" class="font-normal">{{ i18n.t('managerOption', { letter: letters[index]! }) }}</FieldLabel>
            <Input :id="`${id}-option-${index}`" :model-value="option.text" v-bind="i18n.content" :maxlength="itemLimits.optionChars"
              @update:model-value="text => editOption(index, { text: String(text) })"
              :aria-invalid="invalid.options[index]" :aria-describedby="invalid.options[index] ? `${id}-option-${index}-error` : undefined" />
            <FieldError v-if="invalid.options[index]" :id="`${id}-option-${index}-error`">{{ i18n.t('contentFieldRequired') }}</FieldError>
          </Field>
          <Field orientation="horizontal" class="w-auto self-end sm:pb-2">
            <RadioGroupItem v-if="form === 'single'" :id="`${id}-correct-${index}`" :value="option.id" />
            <Checkbox v-else :id="`${id}-correct-${index}`" :model-value="option.correct" @update:model-value="checked => markCorrect(index, checked === true)" />
            <FieldLabel :for="`${id}-correct-${index}`" class="font-normal">{{ i18n.t('managerCorrectOption') }}</FieldLabel>
          </Field>
          <Field class="sm:col-span-2">
            <FieldLabel :for="`${id}-feedback-${index}`" class="font-normal text-muted-foreground">{{ i18n.t('managerOptionFeedback') }}</FieldLabel>
            <Input :id="`${id}-feedback-${index}`" :model-value="option.feedback ?? ''" v-bind="i18n.content" :maxlength="itemLimits.feedbackChars"
              @update:model-value="feedback => editOption(index, { feedback: optional(feedback) })" />
          </Field>
        </div>
      </component>
      <FieldError v-if="invalid.correct" :id="id + '-correct-error'">{{ i18n.t('practiceChooseCorrectOption') }}</FieldError>
      <div class="flex flex-wrap gap-2">
        <Button variant="outline" size="sm" type="button" :disabled="disabled || options.length >= itemLimits.options.max"
          @click="setOptions([...options, newOption(options)])">
          <Plus aria-hidden="true" />{{ i18n.t('managerAddOption') }}
        </Button>
        <Button variant="ghost" size="sm" type="button" :disabled="disabled || options.length <= itemLimits.options.min" @click="setOptions(options.slice(0, -1))">
          <Minus aria-hidden="true" />{{ i18n.t('managerRemoveOption') }}
        </Button>
      </div>
    </FieldSet>

    <FieldSet v-else-if="interaction.kind === 'textEntry'">
      <FieldLegend variant="label">{{ i18n.t('managerBlanks') }}</FieldLegend>
      <Field v-for="(blank, index) in blanks" :key="index" :data-invalid="invalid.blanks[index] || undefined">
        <FieldLabel :for="`${id}-blank-${index}`" class="font-normal">{{ i18n.t('managerBlankAnswers', { n: index + 1 }) }}</FieldLabel>
        <Textarea :id="`${id}-blank-${index}`" :model-value="blank.accepted.join('\n')" v-bind="i18n.content" rows="2"
          @update:model-value="text => setBlanks(blanks.map((entry, at) => at === index ? { accepted: String(text).split('\n') } : entry))"
          :aria-invalid="invalid.blanks[index]" :aria-describedby="invalid.blanks[index] ? `${id}-blank-${index}-error` : undefined" />
        <FieldError v-if="invalid.blanks[index]" :id="`${id}-blank-${index}-error`">{{ i18n.t('contentFieldRequired') }}</FieldError>
      </Field>
      <div class="flex flex-wrap gap-2">
        <Button variant="outline" size="sm" type="button" :disabled="disabled || blanks.length >= itemLimits.blanks" @click="setBlanks([...blanks, { accepted: [''] }])">
          <Plus aria-hidden="true" />{{ i18n.t('managerAddBlank') }}
        </Button>
        <Button variant="ghost" size="sm" type="button" :disabled="disabled || blanks.length <= 1" @click="setBlanks(blanks.slice(0, -1))">
          <Minus aria-hidden="true" />{{ i18n.t('managerRemoveBlank') }}
        </Button>
      </div>
    </FieldSet>

    <Field v-else :data-invalid="invalid.reference || undefined">
      <FieldLabel :for="id + '-reference'">{{ i18n.t('practiceReviewCorrectAnswer') }}</FieldLabel>
      <Textarea :id="id + '-reference'" :model-value="interaction.reference" v-bind="i18n.content" rows="2" :maxlength="itemLimits.referenceChars"
        @update:model-value="reference => setInteraction({ kind: 'extendedText', reference: String(reference) })"
        :aria-invalid="invalid.reference" :aria-describedby="invalid.reference ? id + '-reference-error' : undefined" />
      <FieldError v-if="invalid.reference" :id="id + '-reference-error'">{{ i18n.t('contentFieldRequired') }}</FieldError>
    </Field>

    <Field>
      <FieldLabel :for="id + '-hint'">{{ i18n.t('managerHint') }}</FieldLabel>
      <Input :id="id + '-hint'" :model-value="item.hint ?? ''" v-bind="i18n.content" :maxlength="itemLimits.hintChars"
        @update:model-value="hint => update({ hint: optional(hint) })" />
    </Field>
    <Field>
      <FieldLabel :for="id + '-explanation'">{{ i18n.t('managerExplanation') }}</FieldLabel>
      <Textarea :id="id + '-explanation'" :model-value="item.explanation ?? ''" v-bind="i18n.content" rows="3" :maxlength="itemLimits.explanationChars"
        @update:model-value="explanation => update({ explanation: optional(explanation) })" />
    </Field>
  </FieldGroup>
</template>
