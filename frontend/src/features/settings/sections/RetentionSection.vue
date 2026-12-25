<script setup lang="ts">
import { computed } from 'vue'
import { aiTraceRetentionLimits, type OrganizationSettings } from '@testready/shared'
import DraftForm from '@/app/forms/DraftForm.vue'
import { useI18nStore } from '@/i18n/store'
import NumberField, { inRange } from '@/ui/controls/NumberField.vue'
import { useSection } from '../useSettings'

/** How long the records of the tutor's runs are kept. */
const props = defineProps<{ saved: OrganizationSettings['retention'] }>()
const i18n = useI18nStore()
const section = useSection('retention', () => props.saved)
const { draft, busy } = section
const range = { min: aiTraceRetentionLimits.minDays, max: aiTraceRetentionLimits.maxDays }
const valid = computed(() => inRange(draft.value.days, range))
</script>

<template>
  <DraftForm v-slot="{ submitted }" :part="section" :valid="valid">
    <p class="text-sm text-muted-foreground">{{ i18n.t('dataRetentionDescription') }}</p>
    <NumberField v-model="draft.days" :label="i18n.t('dataRetentionDays')" :hint="i18n.t('dataRetentionRange', { min: range.min }, range.max)" :range="range" :disabled="busy" :submitted="submitted" />
  </DraftForm>
</template>
