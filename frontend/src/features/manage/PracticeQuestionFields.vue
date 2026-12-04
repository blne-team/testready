<script setup lang="ts">
import { computed, useId } from 'vue'
import { Minus, Plus, Trash2 } from '@lucide/vue'
import { draftQuestionChoices, draftQuestionLimits, draftQuestionTypes, QuestionType, type Question } from '@testready/shared'
import { useI18nStore } from '@/i18n/store'
import { Button } from '@/ui/components/button'
import { Card, CardAction, CardContent, CardHeader, CardTitle } from '@/ui/components/card'
import { Checkbox } from '@/ui/components/checkbox'
import { Field, FieldError, FieldGroup, FieldLabel, FieldLegend, FieldSet } from '@/ui/components/field'
import { Input } from '@/ui/components/input'
import { NativeSelect, NativeSelectOption } from '@/ui/components/native-select'
import { Textarea } from '@/ui/components/textarea'
import { questionTypeLabels } from '@/ui/question/questionTypes'

/**
 * One question of a practice set draft: type, prompt, options, answer key and worked explanation. After a save attempt
 * (`showErrors`), empty required fields are marked invalid and explained.
 */
const props = defineProps<{ position: number; total: number; removable: boolean; disabled: boolean; showErrors: boolean }>()
const emit = defineEmits<{ remove: [] }>()
const question = defineModel<Question>({ required: true })
const i18n = useI18nStore()
const id = useId()
const letters = 'ABCDEFGH'.slice(0, draftQuestionChoices.max).split('')
const choice = computed(() => question.value.type === QuestionType.SingleChoice || question.value.type === QuestionType.MultiChoice)
const invalid = computed(() => ({
  stem: props.showErrors && !question.value.stem.trim(),
  options: question.value.options.map(option => props.showErrors && !option.trim()),
  answer: props.showErrors && !question.value.answer.trim(),
}))

function setType(value: unknown) {
  const type = draftQuestionTypes.find(item => item === value)
  if (!type) return
  const hadChoices = choice.value
  question.value.type = type
  if (hadChoices && choice.value) {
    if (type === QuestionType.SingleChoice) question.value.answer = question.value.answer[0] || letters[0]!
    return
  }
  question.value.options = choice.value ? Array.from({ length: draftQuestionChoices.min }, () => '') : []
  question.value.answer = choice.value ? letters[0]! : type === QuestionType.TrueFalse ? 'True' : ''
}

function toggleAnswer(letter: string, checked: boolean | 'indeterminate') {
  const selected = new Set(question.value.answer)
  if (checked === true) selected.add(letter)
  else selected.delete(letter)
  question.value.answer = [...selected].sort().join('')
}

function removeOption() {
  const options = question.value.options
  if (options.length <= draftQuestionChoices.min) return
  question.value.answer = question.value.answer.replace(letters[options.length - 1]!, '') || letters[0]!
  options.pop()
}
</script>

<template>
  <Card>
    <CardHeader>
      <CardTitle class="text-base">{{ i18n.t('practiceQuestionNumber', { position, total }) }}</CardTitle>
      <CardAction v-if="removable">
        <Button variant="ghost" size="icon-sm" type="button" :disabled="disabled" :aria-label="i18n.t('practiceRemoveQuestionNumber', { position })"
          @click="emit('remove')">
          <Trash2 aria-hidden="true" />
        </Button>
      </CardAction>
    </CardHeader>
    <CardContent>
      <FieldGroup>
        <Field class="sm:max-w-64">
          <FieldLabel :for="id + '-type'">{{ i18n.t('tableType') }}</FieldLabel>
          <NativeSelect :id="id + '-type'" :model-value="question.type" @update:model-value="setType">
            <NativeSelectOption v-for="type in draftQuestionTypes" :key="type" :value="type">{{ i18n.t(questionTypeLabels[type]) }}</NativeSelectOption>
          </NativeSelect>
        </Field>
        <Field :data-invalid="invalid.stem || undefined">
          <FieldLabel :for="id + '-stem'">{{ i18n.t('managerPrompt') }}</FieldLabel>
          <Textarea :id="id + '-stem'" v-model="question.stem" rows="3" :maxlength="draftQuestionLimits.stem" required
            :aria-invalid="invalid.stem" :aria-describedby="invalid.stem ? id + '-stem-error' : undefined" />
          <FieldError v-if="invalid.stem" :id="id + '-stem-error'">{{ i18n.t('contentFieldRequired') }}</FieldError>
        </Field>
        <FieldSet v-if="choice">
          <FieldLegend variant="label">{{ i18n.t('practiceOptions') }}</FieldLegend>
          <div class="grid gap-3 sm:grid-cols-2">
            <Field v-for="(_, index) in question.options" :key="index" :data-invalid="invalid.options[index] || undefined">
              <FieldLabel :for="`${id}-option-${index}`" class="font-normal">{{ i18n.t('managerOption', { letter: letters[index]! }) }}</FieldLabel>
              <Input :id="`${id}-option-${index}`" v-model="question.options[index]" :maxlength="draftQuestionLimits.option" required
                :aria-invalid="invalid.options[index]" :aria-describedby="invalid.options[index] ? `${id}-option-${index}-error` : undefined" />
              <FieldError v-if="invalid.options[index]" :id="`${id}-option-${index}-error`">{{ i18n.t('contentFieldRequired') }}</FieldError>
            </Field>
          </div>
          <div class="flex flex-wrap gap-2">
            <Button variant="outline" size="sm" type="button" :disabled="disabled || question.options.length >= draftQuestionChoices.max"
              @click="question.options.push('')">
              <Plus aria-hidden="true" />{{ i18n.t('managerAddOption') }}
            </Button>
            <Button variant="ghost" size="sm" type="button" :disabled="disabled || question.options.length <= draftQuestionChoices.min" @click="removeOption">
              <Minus aria-hidden="true" />{{ i18n.t('managerRemoveOption') }}
            </Button>
          </div>
        </FieldSet>
        <FieldSet v-if="question.type === QuestionType.MultiChoice" :data-invalid="invalid.answer || undefined"
          :aria-describedby="invalid.answer ? id + '-answer-error' : undefined">
          <FieldLegend variant="label">{{ i18n.t('workspaceCorrectOptions') }}</FieldLegend>
          <div class="flex flex-wrap gap-x-5 gap-y-3">
            <Field v-for="letter in letters.slice(0, question.options.length)" :key="letter" orientation="horizontal" class="w-auto">
              <Checkbox :id="`${id}-answer-${letter}`" :model-value="question.answer.includes(letter)" :aria-invalid="invalid.answer"
                @update:model-value="checked => toggleAnswer(letter, checked)" />
              <FieldLabel :for="`${id}-answer-${letter}`" class="font-normal">{{ letter }}</FieldLabel>
            </Field>
          </div>
          <FieldError v-if="invalid.answer" :id="id + '-answer-error'">{{ i18n.t('practiceChooseCorrectOption') }}</FieldError>
        </FieldSet>
        <Field v-else-if="question.type === QuestionType.SingleChoice || question.type === QuestionType.TrueFalse" class="sm:max-w-48">
          <FieldLabel :for="id + '-answer'">{{ i18n.t('managerAnswer') }}</FieldLabel>
          <NativeSelect :id="id + '-answer'" v-model="question.answer">
            <template v-if="question.type === QuestionType.TrueFalse">
              <NativeSelectOption value="True">{{ i18n.t('workspaceTrue') }}</NativeSelectOption>
              <NativeSelectOption value="False">{{ i18n.t('workspaceFalse') }}</NativeSelectOption>
            </template>
            <template v-else>
              <NativeSelectOption v-for="letter in letters.slice(0, question.options.length)" :key="letter" :value="letter">{{ letter }}</NativeSelectOption>
            </template>
          </NativeSelect>
        </Field>
        <Field v-else :data-invalid="invalid.answer || undefined">
          <FieldLabel :for="id + '-answer'">{{ i18n.t('practiceReviewCorrectAnswer') }}</FieldLabel>
          <Textarea :id="id + '-answer'" v-model="question.answer" rows="2" :maxlength="draftQuestionLimits.answer" required
            :aria-invalid="invalid.answer" :aria-describedby="invalid.answer ? id + '-answer-error' : undefined" />
          <FieldError v-if="invalid.answer" :id="id + '-answer-error'">{{ i18n.t('contentFieldRequired') }}</FieldError>
        </Field>
        <Field>
          <FieldLabel :for="id + '-analysis'">{{ i18n.t('managerExplanation') }}</FieldLabel>
          <Textarea :id="id + '-analysis'" v-model="question.analysis" rows="3" :maxlength="draftQuestionLimits.analysis" />
        </Field>
      </FieldGroup>
    </CardContent>
  </Card>
</template>
