<script setup lang="ts">
import { computed, ref, useId, watch } from 'vue'
import { toast } from 'vue-sonner'
import { aiUsageLimits, type HostedAiSettingsView } from '@testready/shared'
import { useRequestTask } from '@/app/useRequestTask'
import { useI18nStore } from '@/i18n/store'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import { Button } from '@/ui/components/button'
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/ui/components/card'
import { Field, FieldLabel } from '@/ui/components/field'
import { Input } from '@/ui/components/input'
import { aiApi } from './api'

/** The site's daily tutor token allowance per account, which AI configuration editors set. */
const props = defineProps<{ snapshot: HostedAiSettingsView; canEdit: boolean }>()
const emit = defineEmits<{ saved: [view: HostedAiSettingsView]; denied: [] }>()
const i18n = useI18nStore()
const id = useId()
const { busy, message, run } = useRequestTask(() => emit('denied'))
const tokens = ref(props.snapshot.dailyTokens)
watch(() => props.snapshot.dailyTokens, value => { tokens.value = value })
const changed = computed(() => tokens.value !== props.snapshot.dailyTokens)
const formatted = computed(() => new Intl.NumberFormat(i18n.locale).format(props.snapshot.dailyTokens))

function save() {
  void run(async signal => {
    const view = await aiApi(signal).usage({ revision: props.snapshot.revision, dailyTokens: tokens.value })
    if (signal.aborted) return
    emit('saved', view)
    toast.success(i18n.t('aiDailyTokensSaved'))
  }, undefined, 'workspaceAiSaveError')
}
</script>

<template>
  <Card>
    <form class="contents" :aria-busy="busy" @submit.prevent="save">
      <CardHeader>
        <CardTitle>{{ i18n.t('aiDailyTokensTitle') }}</CardTitle>
        <CardDescription>{{ i18n.t('aiDailyTokensDescription') }}</CardDescription>
      </CardHeader>
      <CardContent class="grid gap-3">
        <Field v-if="canEdit" class="max-w-xs">
          <FieldLabel :for="id">{{ i18n.t('aiDailyTokensLabel') }}</FieldLabel>
          <Input :id="id" v-model.number="tokens" type="number" required step="1"
            :min="aiUsageLimits.minDailyTokens" :max="aiUsageLimits.maxDailyTokens" :disabled="busy" />
        </Field>
        <p v-else class="text-sm">{{ i18n.t('aiDailyTokensReadOnly', { tokens: formatted }) }}</p>
        <WorkspaceNotice v-if="message" tone="error" :text="i18n.t(message)" />
      </CardContent>
      <CardFooter v-if="canEdit">
        <Button type="submit" :disabled="busy || !changed">{{ i18n.t('aiDailyTokensSave') }}</Button>
      </CardFooter>
    </form>
  </Card>
</template>
