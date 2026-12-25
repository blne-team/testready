<script setup lang="ts">
import { computed, onMounted, ref, shallowRef, useTemplateRef } from 'vue'
import { useRouter } from 'vue-router'
import { toast } from 'vue-sonner'
import type { MemberAction, MemberDetail } from '@testready/shared'
import { useOrganization } from '@/app/organization'
import { useRequestTask } from '@/app/useRequestTask'
import AgentRoleWords from '@/app/AgentRoleWords.vue'
import ReadState from '@/app/ReadState.vue'
import ConfirmAction from '@/ui/ConfirmAction.vue'
import MovingList from '@/ui/MovingList.vue'
import PageSection from '@/ui/PageSection.vue'
import { useI18nStore } from '@/i18n/store'
import BackLink from '@/ui/BackLink.vue'
import { domainIcons as domain } from '@/ui/domainIcons'
import ProgressBar from '@/ui/ProgressBar.vue'
import { Badge } from '@/ui/components/badge'
import { Button } from '@/ui/components/button'
import { peopleApi } from './api'
import GiveRoleDialog from './GiveRoleDialog.vue'
import HeldRoles from './HeldRoles.vue'
import MemberActionDialog from './MemberActionDialog.vue'
import { actions } from './memberActions'
import PersonAllowance from './PersonAllowance.vue'
import StatusBadge from './StatusBadge.vue'

/** One person: who they are, what they can reach and why, their groups and storage, and what may be done now. */
const props = defineProps<{ memberId: string }>()
const emit = defineEmits<{ changed: [] }>()
const i18n = useI18nStore()
const router = useRouter()
const organization = useOrganization()
const person = shallowRef<MemberDetail>()
const { message, failure, run } = useRequestTask()
const roles = useTemplateRef('roles')
const load = () => run(async signal => {
  const read = await peopleApi.member(props.memberId, signal)
  if (!signal.aborted) person.value = read
}, 'requestLoadFailed')
onMounted(load)

const asking = ref<MemberAction | null>(null)
async function done(ended: boolean) {
  emit('changed')
  if (ended) await router.replace({ name: 'people', params: { memberId: '' } })
  else await load()
}
const ending = useRequestTask()
const disconnect = (agent: string, closed: () => void) => ending.run(async signal => {
  await peopleApi.endAgent(props.memberId, agent, signal)
  if (signal.aborted) return
  closed()
  toast.success(i18n.t('settingsAgentDisconnected'))
  await load()
}, 'settingsAgentDisconnectError')
/** A person does not give themself a role. */
const givable = computed(() => person.value?.access && organization.may('access.assign') && props.memberId !== organization.current?.member.id)
</script>

<template>
  <div class="grid gap-6">
    <BackLink class="lg:hidden" :to="{ name: 'people', params: { memberId: '' } }" :label="i18n.t('navPeople')" />
    <ReadState v-slot="{ value: read }" :value="person" :message="failure?.status === 404 ? 'personUnavailable' : message" @retry="load">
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
        <template #actions><GiveRoleDialog v-if="givable" :to="{ id: memberId, kind: 'space', name: read.member.name }" @given="roles?.load()" /></template>
        <HeldRoles ref="roles" :holder="memberId" :first="read.access" :read="(cursor, signal) => peopleApi.memberAccess(memberId, cursor, signal)" :empty="i18n.t('personReachNothing')" />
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

      <PersonAllowance v-if="read.ai" :member="read.member" :allowance="read.ai" @changed="ai => person = { ...read, ai }" />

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
              @confirm="closed => disconnect(agent.id, closed)" @update:open="ending.message.value = null">
              <Button type="button" variant="ghost" size="sm" class="pointer-coarse:h-11" :aria-label="`${i18n.t('settingsAgentDisconnect')} · ${agent.name}`">{{ i18n.t('settingsAgentDisconnect') }}</Button>
            </ConfirmAction>
          </li>
        </MovingList>
      </PageSection>
      <MemberActionDialog v-model="asking" :member="read.member" @done="done" />
    </ReadState>
  </div>
</template>
