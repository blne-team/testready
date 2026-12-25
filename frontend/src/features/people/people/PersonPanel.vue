<script setup lang="ts">
import { computed, ref } from 'vue'
import { toast } from 'vue-sonner'
import type { MemberAction } from '@testready/shared'
import { useRead, useSave } from '@/app/requests/data'
import { useOrganization } from '@/app/access/organization'
import AgentRoleWords from '@/app/access/AgentRoleWords.vue'
import ReadState from '@/app/requests/ReadState.vue'
import ConfirmAction from '@/ui/controls/ConfirmAction.vue'
import MovingList from '@/ui/lists/MovingList.vue'
import PageSection from '@/ui/page/PageSection.vue'
import { useI18nStore } from '@/i18n/store'
import BackLink from '@/ui/page/BackLink.vue'
import { domainIcons as domain } from '@/ui/domainIcons'
import ProgressBar from '@/ui/notices/ProgressBar.vue'
import { Badge } from '@/ui/components/badge'
import { Button } from '@/ui/components/button'
import { peopleApi } from '../api'
import GiveRoleDialog from '../roles/GiveRoleDialog.vue'
import HeldRoles from '../roles/HeldRoles.vue'
import MemberActionDialog from './MemberActionDialog.vue'
import { actions } from './memberActions'
import PersonAllowance from './PersonAllowance.vue'
import StatusBadge from './StatusBadge.vue'

/** One person: who they are, what they can reach and why, their groups and storage, and what may be done now. */
const props = defineProps<{ memberId: string }>()
const i18n = useI18nStore()
const organization = useOrganization()
const { value: person, message, failure, retry } = useRead(() => peopleApi.member(props.memberId))

const asking = ref<MemberAction | null>(null)
const ending = useSave(({ agent }: { agent: string; closed: () => void }, signal) => peopleApi.endAgent(props.memberId, agent, signal), {
  onSaved(_ended, { closed }) {
    closed()
    toast.success(i18n.t('settingsAgentDisconnected'))
  },
  fallback: 'settingsAgentDisconnectError',
})
/** A person does not give themself a role. */
const givable = computed(() => person.value?.access && organization.may('access.assign') && props.memberId !== organization.current?.member.id)
</script>

<template>
  <div class="grid gap-6">
    <BackLink class="lg:hidden" :to="{ name: 'people', params: { memberId: '' } }" :label="i18n.t('navPeople')" />
    <ReadState v-slot="{ value: read }" :value="person" :message="failure?.status === 404 ? 'personUnavailable' : message" @retry="retry">
      <header class="grid gap-3">
        <div class="flex flex-wrap items-start justify-between gap-3">
          <div class="min-w-0">
            <h2 class="text-xl font-semibold wrap-anywhere"><bdi>{{ read.member.name }}</bdi></h2>
            <p v-if="read.member.email" class="text-sm text-muted-foreground wrap-anywhere" dir="ltr">{{ read.member.email }}</p>
            <p class="text-sm text-muted-foreground">{{ i18n.t('personJoined', { date: i18n.d(read.joinedAt, 'date') }) }}</p>
          </div>
          <StatusBadge :status="read.member.status" />
        </div>
        <div v-if="read.actions.length" class="flex flex-wrap gap-2">
          <Button v-for="action in read.actions" :key="action" type="button" variant="outline" size="sm" class="pointer-coarse:h-11" :class="actions[action].destructive && 'text-destructive'" @click="asking = action">{{ i18n.t(actions[action].label) }}</Button>
        </div>
      </header>

      <PageSection v-if="read.access" panel :title="i18n.t('personReach', { name: read.member.name })">
        <template #actions><GiveRoleDialog v-if="givable" :to="{ id: memberId, kind: 'space', name: read.member.name }" /></template>
        <HeldRoles :holder="memberId" :first="read.access" :list="peopleApi.memberAccess(memberId)" :empty="i18n.t('personReachNothing')" />
      </PageSection>

      <PageSection v-if="read.groups" panel :title="i18n.t('navGroups')">
        <p v-if="!read.groups.length" class="text-sm text-muted-foreground">{{ i18n.t('personNoGroups') }}</p>
        <ul v-else class="flex flex-wrap gap-2">
          <li v-for="group in read.groups" :key="group.id"><Button variant="secondary" size="sm" class="pointer-coarse:h-11" as-child><RouterLink :to="{ name: 'groups', params: { groupId: group.id } }"><bdi>{{ group.name }}</bdi></RouterLink></Button></li>
        </ul>
      </PageSection>

      <PageSection v-if="read.storage" panel :title="i18n.t('quotaFiles')">
        <ProgressBar :value="read.storage.used.fileBytes" :max="Math.max(1, read.storage.quotas.fileBytes)" :label="i18n.t('quotaFiles')" />
        <p class="text-sm text-muted-foreground tabular-nums">{{ i18n.t('quotaUsed', { used: i18n.formatFileSize(read.storage.used.fileBytes), limit: i18n.formatFileSize(read.storage.quotas.fileBytes) }) }}</p>
      </PageSection>

      <PersonAllowance v-if="read.ai" :member="read.member" :allowance="read.ai" />

      <PageSection v-if="read.agents.length" panel :title="i18n.t('personAgents')">
        <MovingList>
          <li v-for="agent in read.agents" :key="agent.id" class="flex flex-wrap items-center gap-x-4 gap-y-1 py-2.5">
            <div class="grid min-w-0 flex-1 basis-48 gap-1 text-sm">
              <p class="flex flex-wrap items-center gap-2 text-muted-foreground"><Badge variant="secondary"><domain.agent aria-hidden="true" /><bdi>{{ agent.name }}</bdi></Badge>{{ i18n.d(agent.connectedAt, 'date') }}</p>
              <p v-if="agent.roles === null">{{ i18n.t('personAgentAll') }}</p>
              <AgentRoleWords v-for="role in agent.roles ?? []" :key="`${role.scope.id} ${role.roleId}`" :role="role" />
            </div>
            <ConfirmAction v-if="read.endsAgents" :title="i18n.t('settingsAgentDisconnectTitle', { name: agent.name })" :description="i18n.t('personAgentDisconnect', { name: read.member.name })"
              :confirm-label="i18n.t('settingsAgentDisconnect')" :busy="ending.busy.value" :error="ending.message.value && i18n.t(ending.message.value)" destructive
              @confirm="closed => ending.save({ agent: agent.id, closed })" @update:open="ending.clear()">
              <Button type="button" variant="ghost" size="sm" class="pointer-coarse:h-11" :aria-label="`${i18n.t('settingsAgentDisconnect')} · ${agent.name}`">{{ i18n.t('settingsAgentDisconnect') }}</Button>
            </ConfirmAction>
          </li>
        </MovingList>
      </PageSection>
      <MemberActionDialog v-model="asking" :member="read.member" />
    </ReadState>
  </div>
</template>
