<script setup lang="ts">
import { ref } from 'vue'
import { aiUsageLimits, type Member, type MemberAiAllowance } from '@testready/shared'
import { useOrganization } from '@/app/access/organization'
import { useKept, useSave } from '@/app/requests/data'
import { useI18nStore } from '@/i18n/store'
import type { TextKey } from '@/i18n/messages'
import DialogContent from '@/ui/overlays/DialogContent.vue'
import NumberField, { inRange } from '@/ui/controls/NumberField.vue'
import PageSection from '@/ui/page/PageSection.vue'
import ProgressBar from '@/ui/notices/ProgressBar.vue'
import WorkspaceNotice from '@/ui/notices/WorkspaceNotice.vue'
import { Button } from '@/ui/components/button'
import { Dialog, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from '@/ui/components/dialog'
import { FieldGroup } from '@/ui/components/field'
import { Spinner } from '@/ui/components/spinner'
import { peopleApi } from '../api'

/** What a person used of their AI today, how much they may, and why; and giving them an allowance of their own. */
const props = defineProps<{ member: Pick<Member, 'id' | 'name'>; allowance: MemberAiAllowance }>()
const i18n = useI18nStore()
const organization = useOrganization()
const kept = useKept()
const take = (ai: MemberAiAllowance) => kept.amend(peopleApi.member(props.member.id), person => ({ ...person, ai }))
const from = { member: 'aiAllowanceOwn', group: 'aiAllowanceGroup', organization: 'aiAllowanceEveryone' } as const satisfies Record<MemberAiAllowance['source'], TextKey>
const range = { min: aiUsageLimits.minDailyTokens, max: aiUsageLimits.maxDailyTokens }
const open = ref(false)
const submitted = ref(false)
const tokens = ref(0)
const { busy, message, save, clear } = useSave((dailyTokens: number | null, signal) => peopleApi.setAllowance(props.member.id, { dailyTokens, expected: props.allowance.own }, signal), {
  takes: take,
  onSaved: () => { open.value = false },
  onRefused(error) {
    const now = error.status === 409 ? error.details.current as MemberAiAllowance | null | undefined : null
    if (now) take(now)
  },
})
function begin() {
  tokens.value = props.allowance.effective
  submitted.value = false
  clear()
}
function submit() {
  submitted.value = true
  if (inRange(tokens.value, range)) save(tokens.value)
}
</script>

<template>
  <PageSection panel :title="i18n.t('aiToday')">
    <template #actions>
      <Dialog v-if="organization.may('ai.config.write')" v-model:open="open" @update:open="shown => { if (shown) begin() }">
        <DialogTrigger as-child><Button type="button" variant="outline" size="sm" class="pointer-coarse:h-11">{{ i18n.t('aiChange') }}</Button></DialogTrigger>
        <DialogContent class="sm:max-w-md">
          <form class="grid gap-5" novalidate @submit.prevent="submit">
            <DialogHeader>
              <DialogTitle class="wrap-anywhere">{{ i18n.t('aiAllowanceFor', { name: member.name }) }}</DialogTitle>
              <DialogDescription>{{ i18n.t('aiAllowanceMeans') }}</DialogDescription>
            </DialogHeader>
            <FieldGroup><NumberField v-model="tokens" :label="i18n.t('workspaceAiGroupAllowance')" :hint="i18n.t('aiAllowanceZero')" :range="range" :disabled="busy" :submitted="submitted" /></FieldGroup>
            <WorkspaceNotice v-if="message" tone="error" :text="i18n.t(message)" />
            <DialogFooter>
              <Button v-if="allowance.own !== null" type="button" variant="outline" :disabled="busy" @click="save(null)">{{ i18n.t('aiAllowanceClear') }}</Button>
              <Button type="submit" :disabled="busy"><Spinner v-if="busy" aria-hidden="true" />{{ i18n.t('learningSave') }}</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </template>
    <ProgressBar v-if="allowance.effective" :value="Math.min(allowance.usedToday, allowance.effective)" :max="allowance.effective" :label="i18n.t('aiToday')" />
    <p class="text-sm text-muted-foreground tabular-nums">{{ allowance.effective ? i18n.t('aiUsedToday', { used: i18n.n(allowance.usedToday), limit: i18n.n(allowance.effective) }) : i18n.t('aiAllowanceNone') }} · {{ i18n.t(from[allowance.source]) }}</p>
  </PageSection>
</template>
