<script setup lang="ts">
import { computed, useId } from 'vue'
import { Plus, X } from '@lucide/vue'
import { itemLimits, optionLetters as letters, type Item, type Question, type QuestionImage } from '@testready/shared'
import { schemaIssueText } from '@/app/requests/schemaIssues'
import type { RequestMessage } from '@/app/requests/useRequestTask'
import type { TextKey } from '@/i18n/messages'
import { useI18nStore } from '@/i18n/store'
import { Button } from '@/ui/components/button'
import { Checkbox } from '@/ui/components/checkbox'
import { Field, FieldError, FieldGroup, FieldLabel, FieldLegend, FieldSet } from '@/ui/components/field'
import { Input } from '@/ui/components/input'
import { NativeSelect, NativeSelectOption } from '@/ui/components/native-select'
import { RadioGroup, RadioGroupItem } from '@/ui/components/radio-group'
import { Textarea } from '@/ui/components/textarea'
import { issuesOf } from './questionDraft'
import QuestionImageField from './QuestionImageField.vue'

/**
 * One question of a practice set (`v-model:question`; every change is a new question): what it asks (choose one, choose
 * several, fill in blanks, or a written answer), its prompt and image, the options with the correct ones and each one's
 * feedback, each blank's accepted answers, or the reference a written answer is judged against, and a hint and worked
 * explanation. Once a save was tried (`showErrors`), each field says what it still needs.
 */
const props = defineProps<{ disabled: boolean; showErrors: boolean; storing: boolean; imageMessage: RequestMessage | null }>()
const question = defineModel<Question>('question', { required: true })
const emit = defineEmits<{ image: [file: File] }>()
const i18n = useI18nStore()
const id = useId()

type Interaction = Item['interaction']
type Choice = Extract<Interaction, { kind: 'choice' }>
type Option = Choice['options'][number]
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

const write = (next: Item) => { question.value = { ...question.value, item: next } }
const setInteraction = (next: Interaction) => write({ ...item.value, interaction: next })
/** `record` with `value` as its `field`, or without the field once it is empty: what was typed and erased again is no change. */
function withOptional<T extends object, K extends keyof T>(record: T, field: K, value: T[K] | undefined): T {
  const { [field]: _before, ...rest } = record
  return (value ? { ...rest, [field]: value } : rest) as T
}
const setImage = (image: QuestionImage | undefined) => { question.value = withOptional(question.value, 'image', image) }

const issues = computed(() => props.showErrors ? issuesOf(question.value) : [])
/** What the field at `path` of the item still needs. */
function problem(...path: (string | number)[]) {
  const issue = issues.value.find(found => path.every((part, index) => found.path[index] === part))
  return issue && (issue.code === 'too_small' ? i18n.t('contentFieldRequired') : schemaIssueText(issue, i18n))
}
/** What the options need together, such as a correct one, and not one of them. */
const together = computed(() => {
  const issue = issues.value.find(({ path }) => path[1] === 'options' && path.length === 2)
  return issue && schemaIssueText(issue, i18n)
})

/** An option with an id no other option of the question has: the first free letter. */
const newOption = (taken: readonly { id: string }[], correct = false): Option =>
  ({ id: letters.map(letter => letter.toLowerCase()).find(letter => !taken.some(option => option.id === letter))!, text: '', correct })

/** Changes what the question asks, keeping its options between choose one and choose several. */
function setForm(value: unknown) {
  const next = forms.find(entry => entry.value === value)?.value
  if (!next || next === form.value) return
  if (next === 'single' || next === 'multiple') {
    const kept = options.value.length ? options.value : [newOption([], true), newOption([{ id: 'a' }])]
    const correct = Math.max(kept.findIndex(option => option.correct), 0)
    setInteraction({ kind: 'choice', multiple: next === 'multiple', options: next === 'single' ? kept.map((option, index) => ({ ...option, correct: index === correct })) : [...kept] })
  } else setInteraction(next === 'textEntry' ? { kind: 'textEntry', blanks: [{ accepted: [''] }] } : { kind: 'extendedText', reference: '' })
}

const setOptions = (next: Option[]) => setInteraction({ kind: 'choice', multiple: form.value === 'multiple', options: next })
const editOption = (index: number, option: Option) => setOptions(options.value.map((before, at) => at === index ? option : before))
const markCorrect = (index: number, correct: boolean) => setOptions(options.value.map((option, at) =>
  form.value === 'single' ? { ...option, correct: at === index } : at === index ? { ...option, correct } : option))
const correctGroup = computed(() => form.value === 'single' ? {
  modelValue: options.value.find(option => option.correct)?.id ?? '', 'aria-label': i18n.t('managerAnswer'), disabled: props.disabled,
  'onUpdate:modelValue': (value: unknown) => markCorrect(options.value.findIndex(option => option.id === value), true),
} : {})
const setBlanks = (next: { accepted: string[] }[]) => setInteraction({ kind: 'textEntry', blanks: next })
</script>

<template>
  <FieldGroup>
    <Field class="sm:max-w-64">
      <FieldLabel :for="`${id}-form`">{{ i18n.t('tableType') }}</FieldLabel>
      <NativeSelect :id="`${id}-form`" :model-value="form" class="pointer-coarse:h-11" :disabled="disabled" @update:model-value="setForm">
        <NativeSelectOption v-for="entry in forms" :key="entry.value" :value="entry.value">{{ i18n.t(entry.label) }}</NativeSelectOption>
      </NativeSelect>
    </Field>
    <Field :data-invalid="!!problem('prompt') || undefined">
      <FieldLabel :for="`${id}-prompt`">{{ i18n.t('managerPrompt') }}</FieldLabel>
      <Textarea :id="`${id}-prompt`" data-prompt :model-value="item.prompt" v-bind="i18n.content" rows="3" :maxlength="itemLimits.promptChars" :disabled="disabled"
        :aria-invalid="!!problem('prompt')" :aria-describedby="problem('prompt') && `${id}-prompt-error`" @update:model-value="prompt => write({ ...item, prompt: String(prompt) })" />
      <FieldError v-if="problem('prompt')" :id="`${id}-prompt-error`">{{ problem('prompt') }}</FieldError>
    </Field>
    <QuestionImageField :model-value="question.image" :disabled="disabled" :storing="storing" :message="imageMessage" @update:model-value="setImage" @choose="file => emit('image', file)" />

    <FieldSet v-if="interaction.kind === 'choice'" class="min-w-0" :data-invalid="!!together || undefined" :aria-describedby="together && `${id}-options-error`">
      <FieldLegend variant="label">{{ i18n.t('practiceOptions') }}</FieldLegend>
      <!-- A choose-one's correct option is one radio group across the options. -->
      <component :is="form === 'single' ? RadioGroup : 'div'" class="grid gap-3" v-bind="correctGroup">
        <div v-for="(option, index) in options" :key="option.id" role="group" :aria-label="i18n.t('managerOption', { letter: letters[index]! })"
          class="grid gap-2 rounded-xl border-2 p-3 transition-colors" :class="option.correct ? 'border-primary bg-primary/5' : 'border-border'">
          <div class="flex items-center gap-3">
            <span class="flex size-8 shrink-0 items-center justify-center rounded-full text-xs font-bold" :class="option.correct ? 'bg-primary text-primary-foreground' : 'bg-muted text-muted-foreground'" aria-hidden="true">{{ letters[index] }}</span>
            <label class="flex min-h-8 items-center gap-2 text-sm pointer-coarse:min-h-11">
              <RadioGroupItem v-if="form === 'single'" :value="option.id" />
              <Checkbox v-else :model-value="option.correct" :disabled="disabled" @update:model-value="checked => markCorrect(index, checked === true)" />
              {{ i18n.t('managerCorrectOption') }}
            </label>
            <Button variant="ghost" size="icon-sm" type="button" class="ms-auto pointer-coarse:size-11" :disabled="disabled || options.length <= itemLimits.options.min"
              :aria-label="i18n.t('questionOptionRemove', { letter: letters[index]! })" @click="setOptions(options.filter((_, at) => at !== index))"><X aria-hidden="true" /></Button>
          </div>
          <Input :model-value="option.text" v-bind="i18n.content" class="bg-background" :aria-label="i18n.t('questionOptionText')" :maxlength="itemLimits.optionChars" :disabled="disabled"
            :aria-invalid="!!problem('interaction', 'options', index, 'text')" :aria-describedby="problem('interaction', 'options', index, 'text') && `${id}-option-${index}-error`"
            @update:model-value="text => editOption(index, { ...option, text: String(text) })" />
          <FieldError v-if="problem('interaction', 'options', index, 'text')" :id="`${id}-option-${index}-error`">{{ problem('interaction', 'options', index, 'text') }}</FieldError>
          <Input :model-value="option.feedback ?? ''" v-bind="i18n.content" class="bg-background" :aria-label="i18n.t('managerOptionFeedback')" :placeholder="i18n.t('managerOptionFeedback')" :maxlength="itemLimits.feedbackChars" :disabled="disabled"
            @update:model-value="feedback => editOption(index, withOptional(option, 'feedback', String(feedback)))" />
        </div>
      </component>
      <FieldError v-if="together" :id="`${id}-options-error`">{{ together }}</FieldError>
      <Button variant="outline" size="sm" type="button" class="justify-self-start pointer-coarse:h-11" :disabled="disabled || options.length >= itemLimits.options.max" @click="setOptions([...options, newOption(options)])">
        <Plus aria-hidden="true" />{{ i18n.t('managerAddOption') }}
      </Button>
    </FieldSet>

    <FieldSet v-else-if="interaction.kind === 'textEntry'" class="min-w-0">
      <FieldLegend variant="label">{{ i18n.t('managerBlanks') }}</FieldLegend>
      <Field v-for="(blank, index) in blanks" :key="index" :data-invalid="!!problem('interaction', 'blanks', index) || undefined">
        <div class="flex items-center justify-between gap-2">
          <FieldLabel :for="`${id}-blank-${index}`" class="font-normal">{{ i18n.t('managerBlankAnswers', { n: index + 1 }) }}</FieldLabel>
          <Button v-if="blanks.length > 1" variant="ghost" size="icon-sm" type="button" class="pointer-coarse:size-11" :disabled="disabled"
            :aria-label="i18n.t('questionBlankRemove', { n: index + 1 })" @click="setBlanks(blanks.filter((_, at) => at !== index))"><X aria-hidden="true" /></Button>
        </div>
        <Textarea :id="`${id}-blank-${index}`" :model-value="blank.accepted.join('\n')" v-bind="i18n.content" rows="2" :disabled="disabled"
          :aria-invalid="!!problem('interaction', 'blanks', index)" :aria-describedby="problem('interaction', 'blanks', index) && `${id}-blank-${index}-error`"
          @update:model-value="text => setBlanks(blanks.map((entry, at) => at === index ? { accepted: String(text).split('\n') } : entry))" />
        <FieldError v-if="problem('interaction', 'blanks', index)" :id="`${id}-blank-${index}-error`">{{ problem('interaction', 'blanks', index) }}</FieldError>
      </Field>
      <Button variant="outline" size="sm" type="button" class="justify-self-start pointer-coarse:h-11" :disabled="disabled || blanks.length >= itemLimits.blanks" @click="setBlanks([...blanks, { accepted: [''] }])">
        <Plus aria-hidden="true" />{{ i18n.t('managerAddBlank') }}
      </Button>
    </FieldSet>

    <Field v-else :data-invalid="!!problem('interaction', 'reference') || undefined">
      <FieldLabel :for="`${id}-reference`">{{ i18n.t('practiceReviewCorrectAnswer') }}</FieldLabel>
      <Textarea :id="`${id}-reference`" :model-value="interaction.reference" v-bind="i18n.content" rows="3" :maxlength="itemLimits.referenceChars" :disabled="disabled"
        :aria-invalid="!!problem('interaction', 'reference')" :aria-describedby="problem('interaction', 'reference') && `${id}-reference-error`"
        @update:model-value="reference => setInteraction({ kind: 'extendedText', reference: String(reference) })" />
      <FieldError v-if="problem('interaction', 'reference')" :id="`${id}-reference-error`">{{ problem('interaction', 'reference') }}</FieldError>
    </Field>

    <Field>
      <FieldLabel :for="`${id}-hint`">{{ i18n.t('managerHint') }}</FieldLabel>
      <Input :id="`${id}-hint`" :model-value="item.hint ?? ''" v-bind="i18n.content" :maxlength="itemLimits.hintChars" :disabled="disabled"
        @update:model-value="hint => write(withOptional(item, 'hint', String(hint)))" />
    </Field>
    <Field>
      <FieldLabel :for="`${id}-explanation`">{{ i18n.t('managerExplanation') }}</FieldLabel>
      <Textarea :id="`${id}-explanation`" :model-value="item.explanation ?? ''" v-bind="i18n.content" rows="4" :maxlength="itemLimits.explanationChars" :disabled="disabled"
        @update:model-value="explanation => write(withOptional(item, 'explanation', String(explanation)))" />
    </Field>
  </FieldGroup>
</template>
