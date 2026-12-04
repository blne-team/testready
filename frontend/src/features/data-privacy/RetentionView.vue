<script setup lang="ts">
import { onMounted, ref, useId } from 'vue'
import { aiTraceRetentionLimits, type AiTraceRetention } from '@testready/shared'
import { useManagerTask } from '@/app/useManagerTask'
import { useI18nStore } from '@/i18n/store'
import WorkspaceHeading from '@/ui/WorkspaceHeading.vue'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import { dataApi } from './api'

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
  }, undefined, 'savedLoadError')
}

function save() {
  const current = retention.value
  if (!current) return
  return run(async signal => {
    const saved = await dataApi(signal).saveRetention({ days: days.value, revision: current.revision })
    if (signal.aborted) return
    retention.value = saved
    days.value = saved.days
  }, 'dataRetentionSaved', 'workspaceAiSaveError')
}

onMounted(load)
</script>

<template>
  <section class="workspace-stack">
    <WorkspaceHeading :title="i18n.t('dataRetentionTitle')" :description="i18n.t('dataRetentionDescription')" />
    <p v-if="!retention && busy" class="workspace-hint" role="status">{{ i18n.t('savedLoading') }}</p>
    <form v-if="retention" class="workspace-panel workspace-stack" :aria-labelledby="id + '-title'" :aria-busy="busy" @submit.prevent="save">
      <h2 :id="id + '-title'" class="workspace-panel-title">{{ i18n.t('dataRetentionConversations') }}</h2>
      <label class="workspace-field">
        {{ i18n.t('dataRetentionDays') }}
        <input v-model.number="days" class="input-outlined" type="number" required :disabled="busy"
          :min="aiTraceRetentionLimits.minDays" :max="aiTraceRetentionLimits.maxDays" step="1" />
      </label>
      <div>
        <button class="btn-filled" type="submit" :disabled="busy || days === retention.days">{{ i18n.t('dataRetentionSave') }}</button>
      </div>
    </form>
    <WorkspaceNotice v-if="message" :tone="message === 'dataRetentionSaved' ? undefined : 'error'" :text="i18n.t(message)">
      <button v-if="!retention" class="btn-outlined" type="button" :disabled="busy" @click="load">{{ i18n.t('savedRetry') }}</button>
    </WorkspaceNotice>
  </section>
</template>
