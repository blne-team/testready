<script setup lang="ts">
import { computed, ref, useId, watch } from 'vue'
import { toast } from 'vue-sonner'
import { aiUsageLimits, type AccountAiAllowance } from '@testready/shared'
import { useRequestTask } from '@/app/useRequestTask'
import { useI18nStore } from '@/i18n/store'
import type { TextKey } from '@/i18n/messages'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import { Button } from '@/ui/components/button'
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/ui/components/card'
import { Field, FieldDescription, FieldError, FieldLabel } from '@/ui/components/field'
import { Input } from '@/ui/components/input'
import { managerApi } from './api'

/**
 * The account's daily tutor allowance: the one that applies now and where it comes from, and for AI configuration editors
 * its own allowance, which applies before its group's and the site default.
 */
const props = defineProps<{ accountId: string; allowance: AccountAiAllowance; canEdit: boolean; locked: boolean }>()
const emit = defineEmits<{ change: [allowance: AccountAiAllowance] }>()
const i18n = useI18nStore()
const id = useId()
const { busy, message, run } = useRequestTask()
const tokens = ref<number | ''>(props.allowance.personal ?? '')
watch(() => props.allowance.personal, personal => { tokens.value = personal ?? '' })
const submitted = ref(false)
const valid = computed(() => typeof tokens.value === 'number' && Number.isInteger(tokens.value) &&
  tokens.value >= aiUsageLimits.minDailyTokens && tokens.value <= aiUsageLimits.maxDailyTokens)
const sources = { account: 'managerAiAllowanceFromAccount', group: 'managerAiAllowanceFromGroup', site: 'managerAiAllowanceFromSite' } as const satisfies Record<AccountAiAllowance['source'], TextKey>

function save(dailyTokens: number | null) {
  submitted.value = true
  if (dailyTokens !== null && !valid.value) return
  const input = { dailyTokens, expected: props.allowance.personal }
  return run(async signal => {
    const allowance = await managerApi.aiAllowance(props.accountId, input, signal)
    if (signal.aborted) return
    submitted.value = false
    emit('change', allowance)
    toast.success(i18n.t('managerSaved'))
  }, 'commonSaveError')
}
</script>

<template>
  <Card>
    <form class="contents" novalidate :aria-busy="busy" @submit.prevent="save(Number(tokens))">
      <CardHeader>
        <CardTitle>{{ i18n.t('aiDailyTokensTitle') }}</CardTitle>
        <CardDescription>{{ i18n.t('managerAiAllowanceHint') }}</CardDescription>
      </CardHeader>
      <CardContent class="grid gap-4">
        <p class="text-sm" role="status">
          <span class="font-medium">{{ allowance.effective ? i18n.t('managerAiAllowanceTokens', { n: i18n.n(allowance.effective) }, allowance.effective) : i18n.t('managerAiAllowanceNone') }}</span>
          · <span class="text-muted-foreground">{{ i18n.t(sources[allowance.source]) }}</span>
        </p>
        <Field v-if="canEdit" class="max-w-xs" :data-invalid="(submitted && !valid) || undefined">
          <FieldLabel :for="id">{{ i18n.t('managerAiAllowancePersonal') }}</FieldLabel>
          <Input :id="id" :model-value="tokens" type="number" step="1" :min="aiUsageLimits.minDailyTokens" :max="aiUsageLimits.maxDailyTokens"
            :placeholder="i18n.t('managerAiAllowanceInherited')" :disabled="busy || locked" :aria-invalid="submitted && !valid"
            @update:model-value="value => tokens = value === '' ? '' : Number(value)" />
          <FieldError v-if="submitted && !valid">
            {{ i18n.t('commonNumberRange', { min: i18n.n(aiUsageLimits.minDailyTokens), max: i18n.n(aiUsageLimits.maxDailyTokens) }) }}
          </FieldError>
          <FieldDescription v-else>{{ i18n.t('managerAiAllowanceZero') }}</FieldDescription>
        </Field>
        <WorkspaceNotice v-if="message" tone="error" :text="i18n.t(message)" />
      </CardContent>
      <CardFooter v-if="canEdit" class="flex flex-wrap gap-2 border-t">
        <Button type="submit" :disabled="busy || locked || tokens === '' || tokens === allowance.personal">{{ i18n.t('aiDailyTokensSave') }}</Button>
        <Button v-if="allowance.personal !== null" variant="ghost" type="button" :disabled="busy || locked" @click="save(null)">
          {{ i18n.t('managerAiAllowanceClear') }}
        </Button>
      </CardFooter>
    </form>
  </Card>
</template>
