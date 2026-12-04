<script setup lang="ts">
import { draftQuestionTypes, type QuestionType } from '@testready/shared'
import { questionTypeLabels } from '@/ui/question/questionTypes'
import { useI18nStore } from '@/i18n/store'

defineProps<{
  selected: QuestionType[]
  counts: Partial<Record<QuestionType, number>>
  max: number
  disabled?: boolean
}>()
const emit = defineEmits<{ toggle: [type: QuestionType]; count: [type: QuestionType, count: number] }>()
const i18n = useI18nStore()
</script>

<template>
  <fieldset :disabled="disabled">
    <legend class="mb-3 block text-label-md font-semibold tracking-wide text-[rgb(var(--md-on-surface-variant))]">{{ i18n.t('genQuestionTypes') }}</legend>
    <div class="mb-5 flex flex-wrap gap-2">
      <button v-for="type in draftQuestionTypes" :key="type" type="button"
        class="chip-filter h-9! rounded-full! px-4! text-xs font-semibold"
        :class="{ 'chip-filter-active shadow-xs': selected.includes(type) }" :aria-pressed="selected.includes(type)" @click="emit('toggle', type)">
        {{ i18n.t(questionTypeLabels[type]) }}
      </button>
    </div>
    <div class="space-y-2.5">
      <label v-for="type in selected" :key="type"
        class="flex flex-wrap items-center gap-3 rounded-2xl border border-[rgb(var(--md-outline-variant)/0.3)] bg-[rgb(var(--md-surface-container-low))] p-3 shadow-xs">
        <span class="rounded-full bg-[rgb(var(--md-primary-container))] px-3 py-1 text-sm font-semibold text-[rgb(var(--md-on-primary-container))]">{{ i18n.t(questionTypeLabels[type]) }}</span>
        <span class="flex-1 text-body-md">{{ i18n.t('genQuestions') }}</span>
        <input :value="counts[type]" type="number" min="1" :max="max" required
          class="input-outlined w-20! text-center font-bold"
          :aria-label="i18n.t('workspaceTypeQuestionCount', { type: i18n.t(questionTypeLabels[type]) })"
          @input="emit('count', type, ($event.target as HTMLInputElement).valueAsNumber)" />
      </label>
    </div>
  </fieldset>
</template>
