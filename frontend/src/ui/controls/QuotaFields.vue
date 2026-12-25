<script lang="ts">
import { learnerQuotaKeys, learnerQuotaRanges, mebibyte, type LearnerQuotas } from '@testready/shared'
import NumberField, { inRange } from './NumberField.vue'

/** Whether every quota is a whole number within its range. */
export const quotasValid = (quotas: LearnerQuotas) => learnerQuotaKeys.every(key => inRange(quotas[key], learnerQuotaRanges[key]))
</script>

<script setup lang="ts">
import { useI18nStore } from '@/i18n/store'
import type { TextKey } from '@/i18n/messages'
import { FieldGroup } from '@/ui/components/field'

/**
 * The fields of an account's quotas, the one form of them wherever they are set (the site default, a learner group, an
 * account): stored files and text in mebibytes, learnings and boards of their own, and the longest written answer.
 */
const quotas = defineModel<LearnerQuotas>({ required: true })
defineProps<{ disabled: boolean; submitted: boolean }>()
const i18n = useI18nStore()

const fields = [
  { key: 'fileBytes', label: 'quotaFiles', hint: 'quotaFilesHint', scale: mebibyte },
  { key: 'textBytes', label: 'quotaText', hint: 'quotaTextHint', scale: mebibyte },
  { key: 'learnings', label: 'quotaLearnings', hint: 'quotaLearningsHint', scale: 1 },
  { key: 'boards', label: 'quotaBoards', hint: 'quotaBoardsHint', scale: 1 },
  { key: 'answerChars', label: 'quotaAnswerChars', hint: 'quotaAnswerCharsHint', scale: 1 },
] as const satisfies readonly { key: keyof LearnerQuotas; label: TextKey; hint: TextKey; scale: number }[]
</script>

<template>
  <FieldGroup class="gap-0 divide-y [&>[data-slot=field]]:py-3">
    <NumberField v-for="field in fields" :key="field.key" :model-value="quotas[field.key]" :label="i18n.t(field.label)" :hint="i18n.t(field.hint)"
      :range="learnerQuotaRanges[field.key]" :scale="field.scale" :disabled="disabled" :submitted="submitted"
      @update:model-value="value => quotas = { ...quotas, [field.key]: value }" />
  </FieldGroup>
</template>
