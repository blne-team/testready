<script setup lang="ts">
import { ref, useId, watch } from 'vue'
import { aiTraceRetentionLimits, type AiTraceRetention } from '@testready/shared'
import { useManagerTask } from '@/app/useManagerTask'
import type { HostedRequestError } from '@/app/http'
import { useI18nStore } from '@/i18n/store'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import { aiApi } from './api'

const props = defineProps<{ retention: AiTraceRetention; canEdit: boolean }>()
const emit = defineEmits<{ saved: [retention: AiTraceRetention]; denied: [error: HostedRequestError] }>()
const i18n = useI18nStore()
const id = useId()
const days = ref(props.retention.days)
const { busy, message, run } = useManagerTask(error => emit('denied', error))
watch(() => props.retention.days, value => { days.value = value })

function save() {
  return run(async signal => {
    const saved = await aiApi(signal).traceRetention({ days: days.value, revision: props.retention.revision })
    if (!signal.aborted) emit('saved', saved)
  }, 'workspaceAiRetentionSaved', 'workspaceAiSaveError')
}
</script>

<template>
  <form class="workspace-panel workspace-stack" :aria-labelledby="id + '-title'" :aria-busy="busy" @submit.prevent="save">
    <h2 :id="id + '-title'" class="workspace-panel-title">{{ i18n.t('workspaceAiRetentionTitle') }}</h2>
    <p class="workspace-hint">{{ i18n.t('workspaceAiRetentionDescription') }}</p>
    <label class="workspace-field">
      {{ i18n.t('workspaceAiRetentionDays') }}
      <input v-model.number="days" class="input-outlined" type="number" required :disabled="!canEdit || busy"
        :min="aiTraceRetentionLimits.minDays" :max="aiTraceRetentionLimits.maxDays" step="1" />
    </label>
    <div v-if="canEdit">
      <button class="btn-filled" type="submit" :disabled="busy || days === retention.days">{{ i18n.t('workspaceAiRetentionSave') }}</button>
    </div>
    <WorkspaceNotice v-if="message" :tone="message === 'workspaceAiRetentionSaved' ? undefined : 'error'" :text="i18n.t(message)" />
  </form>
</template>
