<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { toast } from 'vue-sonner'
import { mebibyte, siteLimitRanges, type SiteLimits, type SiteLimitValues } from '@testready/shared'
import { useDraft } from '@/app/useDraft'
import { useRequestTask } from '@/app/useRequestTask'
import { useI18nStore } from '@/i18n/store'
import type { TextKey } from '@/i18n/messages'
import { Button } from '@/ui/components/button'
import { FieldDescription, FieldGroup, FieldLegend, FieldSet } from '@/ui/components/field'
import DiscardChangesGuard from '@/ui/DiscardChangesGuard.vue'
import LoadingState from '@/ui/LoadingState.vue'
import PageHeader from '@/ui/PageHeader.vue'
import NumberField, { inRange } from '@/ui/NumberField.vue'
import QuotaFields, { quotasValid } from '@/ui/QuotaFields.vue'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import { siteSettingsApi } from './api'

/**
 * The site's protective limits, owner-only: the largest file anyone uploads, how much of a board the tutor reads with
 * each question, and the quotas of every account that has none of its own or from a learner group.
 */
const i18n = useI18nStore()
const { busy, message, failure, run } = useRequestTask()
const saved = ref<SiteLimits>()
const { draft, dirty, reset, commit } = useDraft(saved)
const submitted = ref(false)

/** Each site limit's field: the upload limit entered in whole mebibytes, the tutor's reading in tokens and characters. */
const limitFields = [
  { key: 'uploadBytes', label: 'siteLimitUpload', hint: 'siteLimitUploadHint', scale: mebibyte },
  { key: 'tutorBoardTokens', label: 'siteLimitTutorBoard', hint: 'siteLimitTutorBoardHint', scale: 1 },
  { key: 'tutorObjectChars', label: 'siteLimitTutorObject', hint: 'siteLimitTutorObjectHint', scale: 1 },
] as const satisfies readonly { key: keyof SiteLimitValues; label: TextKey; hint: TextKey; scale: number }[]
const valid = computed(() => !!draft.value && limitFields.every(({ key }) => inRange(draft.value!.limits[key], siteLimitRanges[key]))
  && quotasValid(draft.value.quotas))

function load() {
  return run(async signal => {
    const limits = await siteSettingsApi.limits(signal)
    if (signal.aborted) return
    commit(limits)
    submitted.value = false
  }, 'requestLoadFailed')
}

function save() {
  const current = draft.value
  submitted.value = true
  if (!current || !dirty.value || !valid.value) return
  return run(async signal => {
    const limits = await siteSettingsApi.saveLimits(current, signal)
    if (signal.aborted) return
    commit(limits)
    submitted.value = false
    toast.success(i18n.t('managerSaved'))
  }, 'commonSaveError')
}

onMounted(load)
</script>

<template>
  <section class="grid min-w-0 max-w-3xl gap-6">
    <PageHeader :title="i18n.t('siteLimitsTitle')" />
    <DiscardChangesGuard :dirty="dirty" />
    <WorkspaceNotice v-if="message" tone="error" :text="i18n.t(message)">
      <Button v-if="!saved || failure?.status === 409" variant="outline" size="sm" :disabled="busy" @click="load">
        {{ i18n.t(saved ? 'commonReload' : 'commonRetry') }}
      </Button>
    </WorkspaceNotice>
    <LoadingState v-if="!saved && busy" />

    <form v-if="draft" class="grid gap-6" :aria-busy="busy" novalidate @submit.prevent="save">
      <FieldSet class="min-w-0 gap-3">
        <FieldLegend class="mb-1 text-lg font-semibold">{{ i18n.t('siteLimitsSite') }}</FieldLegend>
        <FieldDescription>{{ i18n.t('siteLimitsSiteHint') }}</FieldDescription>
        <FieldGroup class="gap-0 divide-y border-y [&>[data-slot=field]]:py-3">
          <NumberField v-for="field in limitFields" :key="field.key" v-model="draft.limits[field.key]" :label="i18n.t(field.label)"
            :hint="i18n.t(field.hint)" :range="siteLimitRanges[field.key]" :scale="field.scale" :disabled="busy" :submitted="submitted" />
        </FieldGroup>
      </FieldSet>
      <FieldSet class="min-w-0 gap-3">
        <FieldLegend class="mb-1 text-lg font-semibold">{{ i18n.t('siteLimitsQuotas') }}</FieldLegend>
        <FieldDescription>{{ i18n.t('siteLimitsQuotasHint') }}</FieldDescription>
        <QuotaFields v-model="draft.quotas" class="border-y" :disabled="busy" :submitted="submitted" />
      </FieldSet>
      <div class="flex flex-wrap gap-2">
        <Button type="submit" :disabled="busy || !dirty">{{ i18n.t('siteLimitsSave') }}</Button>
        <Button v-if="dirty" type="button" variant="ghost" :disabled="busy" @click="reset">{{ i18n.t('commonDiscardChanges') }}</Button>
      </div>
    </form>
  </section>
</template>
