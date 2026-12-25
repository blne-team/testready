<script setup lang="ts">
import { computed } from 'vue'
import { aiTraceRetentionLimits, type OrganizationSettings } from '@testready/shared'
import { useI18nStore } from '@/i18n/store'
import NumberField, { inRange } from '@/ui/NumberField.vue'
import SectionForm from './SectionForm.vue'
import { useSection } from './useSettings'

/** How long the records of the tutor's runs are kept. */
const props = defineProps<{ saved: OrganizationSettings['retention'] }>()
const i18n = useI18nStore()
const section = useSection('retention', () => props.saved)
const { draft, busy } = section
const range = { min: aiTraceRetentionLimits.minDays, max: aiTraceRetentionLimits.maxDays }
const valid = computed(() => inRange(draft.value.days, range))
</script>

<template>
  <SectionForm v-slot="{ submitted }" :section="section" :valid="valid">
    <p class="text-sm text-muted-foreground">{{ i18n.t('dataRetentionDescription') }}</p>
    <NumberField v-model="draft.days" :label="i18n.t('dataRetentionDays')" :hint="i18n.t('dataRetentionRange', { min: range.min }, range.max)" :range="range" :disabled="busy" :submitted="submitted" />
  </SectionForm>
</template>
