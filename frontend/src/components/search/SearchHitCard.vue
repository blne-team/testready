<script setup lang="ts">
import { ref } from 'vue'
import { useI18nStore } from '@/stores/i18n'
import type { Question } from '@exameow/shared'
import MarkdownText from '@/components/common/MarkdownText.vue'
import { ChevronDownIcon } from '@heroicons/vue/24/outline'
import { trueFalseLetter } from '@/utils/trueFalseAnswer'

const props = defineProps<{
  question: Pick<Question, 'type' | 'stem' | 'options'> & { answer?: string | null; analysis?: string | null }
  source: string
  score?: number
}>()
const i18n = useI18nStore()
const showAnalysis = ref(false)

const typeLabelKeys: Record<string, 'typeSingle' | 'typeMulti' | 'typeTrueFalse' | 'typeFillBlank' | 'typeShortAnswer'> = {
  single_choice: 'typeSingle',
  multi_choice: 'typeMulti',
  true_false: 'typeTrueFalse',
  fill_blank: 'typeFillBlank',
  short_answer: 'typeShortAnswer',
}

function isCorrectOption(idx: number): boolean {
  const q = props.question
  if (!q.answer) return false
  if (q.type === 'single_choice' || q.type === 'multi_choice') {
    const letters = q.answer.toUpperCase().replace(/[^A-H]/g, '')
    return letters.includes(String.fromCharCode(65 + idx))
  }
  if (q.type === 'true_false') {
    // Option-independent, like QuestionCard and the grader: A = 对/True,
    // B = 错/False, no matter how the bank phrased its option texts.
    return trueFalseLetter(q.answer) === 'ABCDEFGH'[idx]
  }
  return false
}
</script>

<template>
  <div class="card-outlined p-4">
    <div class="flex items-center gap-2 flex-wrap mb-2">
      <span
        class="text-[11px] font-medium px-2 py-0.5 rounded-full"
        :style="{ backgroundColor: 'rgb(var(--md-secondary-container))', color: 'rgb(var(--md-on-secondary-container))' }"
      >
        {{ i18n.t(typeLabelKeys[question.type] || 'typeShortAnswer') }}
      </span>
      <span
        class="text-[11px] px-2 py-0.5 rounded-full truncate max-w-[50%]"
        :style="{ backgroundColor: 'rgb(var(--md-surface-container-highest))', color: 'rgb(var(--md-on-surface-variant))' }"
      >
        {{ source }}
      </span>
      <span v-if="score !== undefined" class="text-[11px] ms-auto tabular-nums" style="color: rgb(var(--md-primary))">
        {{ i18n.t('searchSimilarity') }} {{ Math.round(score * 100) }}%
      </span>
    </div>

    <MarkdownText :text="question.stem" class="mb-2 text-body-lg" />

    <div v-if="question.options.length" class="space-y-1 mb-2">
      <div
        v-for="(opt, oi) in question.options"
        :key="oi"
        class="text-body-md flex gap-2"
        :style="{
          color: isCorrectOption(oi) ? 'rgb(var(--md-primary))' : 'rgb(var(--md-on-surface-variant))',
          fontWeight: isCorrectOption(oi) ? 600 : 400,
        }"
      >
        <span>{{ String.fromCharCode(65 + oi) }}.</span>
        <MarkdownText inline :text="opt" class="min-w-0" />
      </div>
    </div>

    <div v-if="question.answer" class="text-body-md mb-1">
      <span class="text-label-lg mr-2" style="color: rgb(var(--md-on-surface-variant))">{{ i18n.t('tableAnswer') }}</span>
      <MarkdownText inline :text="question.answer" class="font-semibold" style="color: rgb(var(--md-primary))" />
    </div>

    <template v-if="question.analysis">
      <button
        class="flex items-center gap-1 text-sm font-medium"
        style="color: rgb(var(--md-primary))"
        @click="showAnalysis = !showAnalysis"
      >
        {{ showAnalysis ? i18n.t('searchHideAnalysis') : i18n.t('searchShowAnalysis') }}
        <ChevronDownIcon
          class="w-4 h-4 transition-transform"
          :style="{ transform: showAnalysis ? 'rotate(180deg)' : 'rotate(0)' }"
        />
      </button>
      <div v-if="showAnalysis" class="text-body-md mt-2" style="color: rgb(var(--md-on-surface-variant))">
        <MarkdownText :text="question.analysis" />
      </div>
    </template>
  </div>
</template>
