<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { toast } from 'vue-sonner'
import type { AccountQuotas, LearnerQuotas } from '@testready/shared'
import { useRequestTask } from '@/app/useRequestTask'
import { useI18nStore } from '@/i18n/store'
import type { TextKey } from '@/i18n/messages'
import { Button } from '@/ui/components/button'
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/ui/components/card'
import QuotaFields, { quotasValid } from '@/ui/QuotaFields.vue'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import { managerApi } from './api'

/**
 * The account's quotas, for the owner: the ones that apply and where they come from, the storage it uses, and its own
 * quotas, which apply before its learner groups' and the site default.
 */
const props = defineProps<{ accountId: string; quotas: AccountQuotas; locked: boolean }>()
const emit = defineEmits<{ change: [quotas: AccountQuotas] }>()
const i18n = useI18nStore()
const { busy, message, run } = useRequestTask()
const editing = ref(false)
const draft = ref<LearnerQuotas>({ ...props.quotas.personal ?? props.quotas.effective })
watch(() => props.quotas, quotas => { draft.value = { ...quotas.personal ?? quotas.effective } })
const submitted = ref(false)
const sources = { account: 'quotaFromAccount', group: 'quotaFromGroup', site: 'quotaFromSite' } as const satisfies Record<AccountQuotas['source'], TextKey>
const effective = computed(() => props.quotas.effective)

function save(quotas: LearnerQuotas | null) {
  submitted.value = true
  if (quotas && !quotasValid(quotas)) return
  return run(async signal => {
    const saved = await managerApi.accountQuotas(props.accountId, { quotas, expected: props.quotas.personal }, signal)
    if (signal.aborted) return
    submitted.value = false
    editing.value = false
    emit('change', saved)
    toast.success(i18n.t('managerSaved'))
  }, 'commonSaveError')
}
</script>

<template>
  <Card>
    <form class="contents" novalidate :aria-busy="busy" @submit.prevent="save(draft)">
      <CardHeader>
        <CardTitle>{{ i18n.t('quotaTitle') }}</CardTitle>
        <CardDescription>{{ i18n.t('quotaAccountHint') }}</CardDescription>
      </CardHeader>
      <CardContent class="grid gap-4">
        <dl class="grid gap-x-6 gap-y-1 text-sm sm:grid-cols-[auto_1fr]">
          <dt class="text-muted-foreground">{{ i18n.t('quotaFiles') }}</dt>
          <dd>{{ i18n.t('quotaUsed', { used: i18n.formatFileSize(quotas.fileUsed), limit: i18n.formatFileSize(effective.fileBytes) }) }}</dd>
          <dt class="text-muted-foreground">{{ i18n.t('quotaText') }}</dt>
          <dd>{{ i18n.t('quotaUsed', { used: i18n.formatFileSize(quotas.textUsed), limit: i18n.formatFileSize(effective.textBytes) }) }}</dd>
          <dt class="text-muted-foreground">{{ i18n.t('quotaLearnings') }}</dt>
          <dd>{{ i18n.n(effective.learnings) }}</dd>
          <dt class="text-muted-foreground">{{ i18n.t('quotaBoards') }}</dt>
          <dd>{{ i18n.n(effective.boards) }}</dd>
          <dt class="text-muted-foreground">{{ i18n.t('quotaAnswerChars') }}</dt>
          <dd>{{ i18n.n(effective.answerChars) }}</dd>
          <dt class="text-muted-foreground">{{ i18n.t('quotaSource') }}</dt>
          <dd>{{ i18n.t(sources[quotas.source]) }}</dd>
        </dl>
        <QuotaFields v-if="editing" v-model="draft" :disabled="busy || locked" :submitted="submitted" />
        <WorkspaceNotice v-if="message" tone="error" :text="i18n.t(message)" />
      </CardContent>
      <CardFooter class="flex flex-wrap gap-2 border-t">
        <template v-if="editing">
          <Button type="submit" :disabled="busy || locked">{{ i18n.t('quotaSave') }}</Button>
          <Button variant="ghost" type="button" :disabled="busy" @click="editing = false; draft = { ...quotas.personal ?? quotas.effective }">
            {{ i18n.t('commonDiscardChanges') }}
          </Button>
        </template>
        <Button v-else variant="outline" type="button" :disabled="busy || locked" @click="editing = true">
          {{ i18n.t(quotas.personal ? 'quotaEditOwn' : 'quotaSetOwn') }}
        </Button>
        <Button v-if="quotas.personal && !editing" variant="ghost" type="button" :disabled="busy || locked" @click="save(null)">
          {{ i18n.t('quotaClearOwn') }}
        </Button>
      </CardFooter>
    </form>
  </Card>
</template>
