<script setup lang="ts">
import { computed } from 'vue'
import { mebibyte, siteLimitRanges, type OrganizationSettings, type SiteLimitValues } from '@testready/shared'
import DraftForm from '@/app/forms/DraftForm.vue'
import { useI18nStore } from '@/i18n/store'
import type { TextKey } from '@/i18n/messages'
import NumberField, { inRange } from '@/ui/controls/NumberField.vue'
import QuotaFields, { quotasValid } from '@/ui/controls/QuotaFields.vue'
import { FieldDescription, FieldGroup, FieldLegend, FieldSet } from '@/ui/components/field'
import { useSection } from '../useSettings'

/** What each person may keep when neither they nor a group of theirs has quotas, and the limits that hold for everyone. */
const props = defineProps<{ saved: OrganizationSettings['limits'] }>()
const i18n = useI18nStore()
const section = useSection('limits', () => props.saved)
const { draft, busy } = section
const fields = [
  { key: 'uploadBytes', label: 'siteLimitUpload', hint: 'siteLimitUploadHint', scale: mebibyte },
  { key: 'tutorBoardTokens', label: 'siteLimitTutorBoard', hint: 'siteLimitTutorBoardHint', scale: 1 },
  { key: 'tutorObjectChars', label: 'siteLimitTutorObject', hint: 'siteLimitTutorObjectHint', scale: 1 },
] as const satisfies readonly { key: keyof SiteLimitValues; label: TextKey; hint: TextKey; scale: number }[]
const valid = computed(() => quotasValid(draft.value.quotas) && fields.every(({ key }) => inRange(draft.value.limits[key], siteLimitRanges[key])))
</script>

<template>
  <DraftForm v-slot="{ submitted }" :part="section" :valid="valid">
    <FieldSet class="min-w-0 gap-2">
      <FieldLegend variant="label">{{ i18n.t('siteLimitsQuotas') }}</FieldLegend>
      <FieldDescription>{{ i18n.t('settingsLimitsQuotasHint') }}</FieldDescription>
      <QuotaFields v-model="draft.quotas" :disabled="busy" :submitted="submitted" />
    </FieldSet>
    <FieldSet class="min-w-0 gap-2">
      <FieldLegend variant="label">{{ i18n.t('settingsLimitsAll') }}</FieldLegend>
      <FieldGroup class="gap-0 divide-y [&>[data-slot=field]]:py-3">
        <NumberField v-for="field in fields" :key="field.key" v-model="draft.limits[field.key]" :label="i18n.t(field.label)" :hint="i18n.t(field.hint)" :range="siteLimitRanges[field.key]" :scale="field.scale" :disabled="busy" :submitted="submitted" />
      </FieldGroup>
    </FieldSet>
  </DraftForm>
</template>
