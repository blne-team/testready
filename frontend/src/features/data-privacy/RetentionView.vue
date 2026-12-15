<script setup lang="ts">
import { computed, onMounted, ref, useId } from 'vue'
import { toast } from 'vue-sonner'
import { aiTraceRetentionLimits, type AiTraceRetention } from '@testready/shared'
import { useDraft } from '@/app/useDraft'
import { useRequestTask } from '@/app/useRequestTask'
import { useI18nStore } from '@/i18n/store'
import { Button } from '@/ui/components/button'
import { Card, CardContent, CardFooter, CardHeader, CardTitle } from '@/ui/components/card'
import { Field, FieldDescription, FieldError, FieldLabel } from '@/ui/components/field'
import { Input } from '@/ui/components/input'
import DiscardChangesGuard from '@/ui/DiscardChangesGuard.vue'
import LoadingState from '@/ui/LoadingState.vue'
import PageHeader from '@/ui/PageHeader.vue'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import { dataApi } from './api'

/** Owner-only retention for tutor run records: how long a run's trace and saved run content are kept. */
const i18n = useI18nStore()
const id = useId()
const retention = ref<AiTraceRetention>()
const { draft, dirty, reset, commit } = useDraft(retention)
const { busy, message, failure, run } = useRequestTask()
const submitted = ref(false)
const daysValid = computed(() => !!draft.value && Number.isInteger(draft.value.days) &&
  draft.value.days >= aiTraceRetentionLimits.minDays && draft.value.days <= aiTraceRetentionLimits.maxDays)

function load() {
  return run(async signal => {
    const current = await dataApi.retention(signal)
    if (signal.aborted) return
    commit(current)
    submitted.value = false
  }, 'requestLoadFailed')
}

function save() {
  const current = draft.value
  submitted.value = true
  if (!current || !dirty.value || !daysValid.value) return
  return run(async signal => {
    const saved = await dataApi.saveRetention(current, signal)
    if (signal.aborted) return
    commit(saved)
    submitted.value = false
    toast.success(i18n.t('dataRetentionSaved'))
  }, 'commonSaveError')
}

onMounted(load)
</script>

<template>
  <section class="grid min-w-0 gap-6">
    <PageHeader :title="i18n.t('dataRetentionTitle')" :description="i18n.t('dataRetentionDescription')" />
    <DiscardChangesGuard :dirty="dirty" />
    <WorkspaceNotice v-if="!draft && message" tone="error" :text="i18n.t(message)">
      <Button variant="outline" size="sm" type="button" :disabled="busy" @click="load">{{ i18n.t('commonRetry') }}</Button>
    </WorkspaceNotice>
    <LoadingState v-else-if="!draft" />
    <Card v-else class="max-w-xl">
      <form class="contents" :aria-busy="busy" novalidate @submit.prevent="save">
        <CardHeader>
          <CardTitle>{{ i18n.t('dataRetentionPeriod') }}</CardTitle>
        </CardHeader>
        <CardContent class="grid gap-4">
          <Field class="max-w-48">
            <FieldLabel :for="id">{{ i18n.t('dataRetentionDays') }}</FieldLabel>
            <Input :id="id" :model-value="draft.days" type="number" :disabled="busy" :aria-describedby="id + '-hint'"
              :aria-invalid="submitted && !daysValid" :min="aiTraceRetentionLimits.minDays" :max="aiTraceRetentionLimits.maxDays" step="1"
              @update:model-value="draft.days = Number($event)" />
            <FieldDescription :id="id + '-hint'">
              {{ i18n.t('dataRetentionRange', { min: aiTraceRetentionLimits.minDays }, aiTraceRetentionLimits.maxDays) }}
            </FieldDescription>
            <FieldError v-if="submitted && !daysValid">
              {{ i18n.t('commonNumberRange', { min: aiTraceRetentionLimits.minDays, max: aiTraceRetentionLimits.maxDays }) }}
            </FieldError>
          </Field>
          <WorkspaceNotice v-if="message" tone="error" :text="i18n.t(message)">
            <Button v-if="failure?.status === 409" variant="outline" size="sm" type="button" :disabled="busy" @click="load">{{ i18n.t('commonReload') }}</Button>
          </WorkspaceNotice>
        </CardContent>
        <CardFooter class="flex flex-wrap gap-2 border-t">
          <Button type="submit" :disabled="busy || !dirty">{{ i18n.t('dataRetentionSave') }}</Button>
          <Button v-if="dirty" variant="ghost" type="button" :disabled="busy" @click="reset">{{ i18n.t('commonDiscardChanges') }}</Button>
        </CardFooter>
      </form>
    </Card>
  </section>
</template>
