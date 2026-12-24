<script setup lang="ts">
import { computed, onMounted, ref, shallowRef, useTemplateRef } from 'vue'
import { useRouter } from 'vue-router'
import { Bot } from '@lucide/vue'
import type { MemberAction, MemberDetail } from '@testready/shared'
import { useOrganization } from '@/app/organization'
import { useRequestTask } from '@/app/useRequestTask'
import ReadState from '@/app/ReadState.vue'
import PageSection from '@/ui/PageSection.vue'
import { useI18nStore } from '@/i18n/store'
import BackLink from '@/ui/BackLink.vue'
import ProgressBar from '@/ui/ProgressBar.vue'
import { Badge } from '@/ui/components/badge'
import { Button } from '@/ui/components/button'
import { peopleApi } from './api'
import GiveRoleDialog from './GiveRoleDialog.vue'
import HeldRoles from './HeldRoles.vue'
import MemberActionDialog from './MemberActionDialog.vue'
import { actions } from './memberActions'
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

      <PageSection v-if="read.agents.length" panel :title="i18n.t('personAgents')">
        <ul class="grid gap-1.5"><li v-for="agent in read.agents" :key="agent.name + agent.connectedAt" class="flex flex-wrap items-center gap-2 text-sm text-muted-foreground"><Badge variant="secondary"><Bot aria-hidden="true" /><bdi>{{ agent.name }}</bdi></Badge>{{ i18n.d(agent.connectedAt, 'date') }}</li></ul>
      </PageSection>
      <MemberActionDialog v-model="asking" :member="read.member" @done="done" />
    </ReadState>
  </div>
</template>
