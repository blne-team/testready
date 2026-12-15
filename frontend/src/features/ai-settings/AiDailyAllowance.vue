<script setup lang="ts">
import { computed, ref, useId } from 'vue'
import { toast } from 'vue-sonner'
import { aiUsageLimits, type HostedAiSettingsView } from '@testready/shared'
import { useDraft } from '@/app/useDraft'
import { useRequestTask } from '@/app/useRequestTask'
import { useI18nStore } from '@/i18n/store'
import DiscardChangesGuard from '@/ui/DiscardChangesGuard.vue'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import { Button } from '@/ui/components/button'
import PageHeader from '@/ui/PageHeader.vue'
import { Field, FieldError, FieldLabel } from '@/ui/components/field'
import { Input } from '@/ui/components/input'
import { aiApi } from './api'

/** The site default daily tutor allowance, for learners without a group or personal allowance; AI configuration editors set it. */
const props = defineProps<{ snapshot: HostedAiSettingsView; canEdit: boolean }>()
const emit = defineEmits<{ saved: [view: HostedAiSettingsView]; reload: [] }>()
const i18n = useI18nStore()
const id = useId()
const { busy, message, failure, run } = useRequestTask()
const { draft: tokens, dirty: changed, reset } = useDraft(() => props.snapshot.dailyTokens)
const submitted = ref(false)
const valid = computed(() => Number.isInteger(tokens.value) && tokens.value >= aiUsageLimits.minDailyTokens && tokens.value <= aiUsageLimits.maxDailyTokens)

function save() {
  submitted.value = true
  if (!changed.value || !valid.value) return
  void run(async signal => {
    const view = await aiApi.usage({ revision: props.snapshot.revision, dailyTokens: tokens.value }, signal)
    if (signal.aborted) return
    emit('saved', view)
    submitted.value = false
    toast.success(i18n.t('aiDailyTokensSaved'))
  }, 'workspaceAiSaveError')
}
</script>

<template>
  <section class="grid min-w-0 max-w-3xl gap-6">
    <PageHeader :title="i18n.t('aiDailyTokensTitle')" :description="i18n.t('aiDailyTokensDescription')" />
    <DiscardChangesGuard :dirty="canEdit && changed" />
    <form class="grid min-w-0 gap-4" :aria-busy="busy" novalidate @submit.prevent="save">
      <div class="grid gap-3">
        <Field v-if="canEdit" class="max-w-xs" :data-invalid="(submitted && !valid) || undefined">
          <FieldLabel :for="id">{{ i18n.t('aiDailyTokensLabel') }}</FieldLabel>
          <Input :id="id" v-model.number="tokens" type="number" step="1" :aria-invalid="submitted && !valid"
            :min="aiUsageLimits.minDailyTokens" :max="aiUsageLimits.maxDailyTokens" :disabled="busy" />
          <FieldError v-if="submitted && !valid">
            {{ i18n.t('commonNumberRange', { min: i18n.n(aiUsageLimits.minDailyTokens), max: i18n.n(aiUsageLimits.maxDailyTokens) }) }}
          </FieldError>
        </Field>
        <p v-else class="text-sm">{{ i18n.t('aiDailyTokensReadOnly', { n: i18n.n(snapshot.dailyTokens) }, snapshot.dailyTokens) }}</p>
        <WorkspaceNotice v-if="message" tone="error" :text="i18n.t(message)">
          <Button v-if="failure?.status === 409" variant="outline" size="sm" type="button" @click="emit('reload')">{{ i18n.t('commonReload') }}</Button>
        </WorkspaceNotice>
      </div>
      <div v-if="canEdit" class="flex flex-wrap gap-2">
        <Button type="submit" :disabled="busy || !changed">{{ i18n.t('aiDailyTokensSave') }}</Button>
        <Button v-if="changed" variant="ghost" type="button" :disabled="busy" @click="reset">{{ i18n.t('commonDiscardChanges') }}</Button>
      </div>
    </form>
  </section>
</template>
