<script setup lang="ts">
import { computed } from 'vue'
import { toast } from 'vue-sonner'
import { aiUsageLimits, type AiConfiguration, type AiGroupAssignment } from '@testready/shared'
import DraftForm from '@/app/forms/DraftForm.vue'
import { useOrganization } from '@/app/access/organization'
import { useSave } from '@/app/requests/data'
import ReadState from '@/app/requests/ReadState.vue'
import { useI18nStore } from '@/i18n/store'
import MovingList from '@/ui/lists/MovingList.vue'
import NumberField, { inRange } from '@/ui/controls/NumberField.vue'
import PageSection from '@/ui/page/PageSection.vue'
import WorkspaceNotice from '@/ui/notices/WorkspaceNotice.vue'
import { Button } from '@/ui/components/button'
import { aiApi } from '../api'
import GroupModelDialog from './GroupModelDialog.vue'
import { useAiChange, useAiGroups, useAiPart } from '../useAi'

/** How much AI each person may use in a day, and the groups with a model and an allowance of their own. */
const props = defineProps<{ ai: AiConfiguration }>()
const i18n = useI18nStore()
const organization = useOrganization()
const locked = !organization.may('ai.config.write')
const range = { min: aiUsageLimits.minDailyTokens, max: aiUsageLimits.maxDailyTokens }
const part = useAiPart(() => props.ai, ({ dailyTokens }) => ({ dailyTokens }), (value, revision, signal) => aiApi.saveDailyTokens({ ...value, revision }, signal))
const { draft, busy } = part
const groups = useAiGroups()
const change = useAiChange()
const modelName = computed(() => new Map(props.ai.profiles.map(({ id, name }) => [id, name])))

const moving = useSave(({ group, given }: { group: AiGroupAssignment; given: boolean }, signal) => change((revision, abort) => given
  ? aiApi.assign(group.id, { profileId: group.profileId, priority: group.priority, dailyTokens: group.dailyTokens, revision }, abort) : aiApi.unassign(group.id, revision, abort), signal), {
  onSaved(_answer, { group, given }) {
    if (!given) toast.success(i18n.t('aiGroupTaken', { name: group.name }), { action: { label: i18n.t('commonUndo'), onClick: () => moving.save({ group, given: true }) } })
  },
})
</script>

<template>
  <div class="grid gap-8">
    <DraftForm v-slot="{ submitted }" :part="part" :valid="inRange(draft.dailyTokens, range)" :locked="locked">
      <NumberField v-model="draft.dailyTokens" :label="i18n.t('workspaceAiGroupAllowance')" :hint="i18n.t('aiDailyTokensDescription')" :range="range" :disabled="busy || locked" :submitted="submitted" />
    </DraftForm>
    <PageSection panel :title="i18n.t('aiGroups')">
      <template #actions>
        <GroupModelDialog v-if="!locked && ai.profiles.length && organization.may('groups.read')" :ai="ai" :assigned="groups.value.value ?? []" />
      </template>
      <ReadState v-slot="{ value: rows }" :value="groups.value.value" :message="groups.message.value" :busy="groups.busy.value" @retry="groups.retry()">
        <p class="text-sm text-muted-foreground">{{ i18n.t(rows.length ? 'workspaceAiPriorityHint' : 'aiGroupsNone') }}</p>
        <WorkspaceNotice v-if="moving.message.value" tone="error" :text="i18n.t(moving.message.value)" />
        <MovingList v-if="rows.length">
          <li v-for="group in rows" :key="group.id" class="flex flex-wrap items-center gap-x-3 gap-y-1 py-2.5">
            <span class="w-8 shrink-0 text-sm text-muted-foreground tabular-nums" :title="i18n.t('workspaceAiPriority')"><span class="sr-only">{{ i18n.t('workspaceAiPriority') }} </span>{{ i18n.n(group.priority) }}</span>
            <span class="grid min-w-0 flex-1 basis-40">
              <span class="font-medium wrap-anywhere"><bdi>{{ group.name }}</bdi></span>
              <span class="text-sm text-muted-foreground wrap-anywhere"><bdi>{{ modelName.get(group.profileId) }}</bdi> · {{ i18n.t('managerAiAllowanceTokens', { n: i18n.n(group.dailyTokens) }, group.dailyTokens) }}</span>
            </span>
            <span v-if="!locked" class="flex">
              <GroupModelDialog :ai="ai" :assigned="rows" :group="group" />
              <Button type="button" variant="ghost" size="sm" class="pointer-coarse:h-11" :disabled="moving.busy.value" :aria-label="`${i18n.t('aiGroupTake')} · ${group.name}`" @click="moving.save({ group, given: false })">{{ i18n.t('aiGroupTake') }}</Button>
            </span>
          </li>
        </MovingList>
      </ReadState>
    </PageSection>
  </div>
</template>
