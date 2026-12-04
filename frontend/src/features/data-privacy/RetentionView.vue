<script setup lang="ts">
import { onMounted, ref, useId } from 'vue'
import { toast } from 'vue-sonner'
import { aiTraceRetentionLimits, type AiTraceRetention } from '@testready/shared'
import { useManagerTask } from '@/app/useManagerTask'
import { useI18nStore } from '@/i18n/store'
import { Button } from '@/ui/components/button'
import { Card, CardContent, CardFooter, CardHeader, CardTitle } from '@/ui/components/card'
import { Field, FieldDescription, FieldLabel } from '@/ui/components/field'
import { Input } from '@/ui/components/input'
import { Skeleton } from '@/ui/components/skeleton'
import WorkspaceHeading from '@/ui/WorkspaceHeading.vue'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import { dataApi } from './api'

/** Owner-only retention for tutor run records and saved conversations. */
const emit = defineEmits<{ denied: [] }>()
const i18n = useI18nStore()
const id = useId()
const retention = ref<AiTraceRetention>()
const days = ref<number>(aiTraceRetentionLimits.defaultDays)
const { busy, message, run } = useManagerTask(() => emit('denied'))

function load() {
  return run(async signal => {
    const current = await dataApi(signal).retention()
    if (signal.aborted) return
    retention.value = current
    days.value = current.days
  })
}

function save() {
  const current = retention.value
  if (!current) return
  return run(async signal => {
    const saved = await dataApi(signal).saveRetention({ days: days.value, revision: current.revision })
    if (signal.aborted) return
    retention.value = saved
    days.value = saved.days
    toast.success(i18n.t('dataRetentionSaved'))
  }, undefined, 'managerUpdateError')
}

onMounted(load)
</script>

<template>
  <section class="grid min-w-0 gap-6">
    <WorkspaceHeading :title="i18n.t('dataRetentionTitle')" :description="i18n.t('dataRetentionDescription')" />
    <WorkspaceNotice v-if="!retention && message" tone="error" :text="i18n.t(message)">
      <Button variant="outline" size="sm" type="button" :disabled="busy" @click="load">{{ i18n.t('savedRetry') }}</Button>
    </WorkspaceNotice>
    <Skeleton v-else-if="!retention" class="h-48 w-full max-w-xl" role="status" :aria-label="i18n.t('managerLoading')" />
    <Card v-else class="max-w-xl">
      <form class="contents" :aria-busy="busy" @submit.prevent="save">
        <CardHeader>
          <CardTitle>{{ i18n.t('dataRetentionConversations') }}</CardTitle>
        </CardHeader>
        <CardContent class="grid gap-4">
          <Field class="max-w-48">
            <FieldLabel :for="id">{{ i18n.t('dataRetentionDays') }}</FieldLabel>
            <Input :id="id" :model-value="days" type="number" required :disabled="busy" :aria-describedby="id + '-hint'"
              :min="aiTraceRetentionLimits.minDays" :max="aiTraceRetentionLimits.maxDays" step="1" @update:model-value="days = Number($event)" />
          </Field>
          <FieldDescription :id="id + '-hint'">
            {{ i18n.t('dataRetentionRange', { min: aiTraceRetentionLimits.minDays, max: aiTraceRetentionLimits.maxDays }) }}
          </FieldDescription>
          <WorkspaceNotice v-if="message" tone="error" :text="i18n.t(message)" />
        </CardContent>
        <CardFooter class="border-t">
          <Button type="submit" :disabled="busy || days === retention.days">{{ i18n.t('dataRetentionSave') }}</Button>
        </CardFooter>
      </form>
    </Card>
  </section>
</template>
