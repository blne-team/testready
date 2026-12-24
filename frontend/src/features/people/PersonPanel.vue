<script setup lang="ts">
import { computed, onMounted, ref, shallowRef, useTemplateRef } from 'vue'
import { useRouter } from 'vue-router'
import { Bot } from '@lucide/vue'
import type { MemberAction, MemberDetail } from '@testready/shared'
import { useOrganization } from '@/app/organization'
import { useRequestTask } from '@/app/useRequestTask'
import { useI18nStore } from '@/i18n/store'
import BackLink from '@/ui/BackLink.vue'
import LoadingState from '@/ui/LoadingState.vue'
import ProgressBar from '@/ui/ProgressBar.vue'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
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
    <WorkspaceNotice v-if="message" tone="error" :text="i18n.t(failure?.status === 404 ? 'personUnavailable' : message)"><Button variant="outline" size="sm" @click="load">{{ i18n.t('commonRetry') }}</Button></WorkspaceNotice>
    <LoadingState v-else-if="!person" />
    <template v-if="person">
      <header class="grid gap-3">
        <div class="flex flex-wrap items-start justify-between gap-3">
          <div class="min-w-0">
            <h2 class="text-xl font-semibold wrap-anywhere"><bdi>{{ person.member.name }}</bdi></h2>
            <p v-if="person.member.email" class="text-sm text-muted-foreground wrap-anywhere" dir="ltr">{{ person.member.email }}</p>
            <p class="text-sm text-muted-foreground">{{ i18n.t('personJoined', { date: i18n.d(person.joinedAt, 'date') }) }}</p>
          </div>
          <StatusBadge :status="person.member.status" />
        </div>
        <div v-if="person.actions.length" class="flex flex-wrap gap-2">
          <Button v-for="action in person.actions" :key="action" type="button" variant="outline" size="sm" class="pointer-coarse:h-11" :class="actions[action].destructive && 'text-destructive'" @click="asking = action">{{ i18n.t(actions[action].label) }}</Button>
        </div>
      </header>

      <section v-if="person.access" class="grid gap-2" aria-labelledby="person-reach">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <h3 id="person-reach" class="font-semibold wrap-anywhere">{{ i18n.t('personReach', { name: person.member.name }) }}</h3>
          <GiveRoleDialog v-if="givable" :to="{ id: memberId, kind: 'space', name: person.member.name }" @given="roles?.load()" />
        </div>
        <HeldRoles ref="roles" :holder="memberId" :first="person.access" :read="(cursor, signal) => peopleApi.memberAccess(memberId, cursor, signal)" :empty="i18n.t('personReachNothing')" />
      </section>

      <section v-if="person.groups" class="grid gap-2" aria-labelledby="person-groups">
        <h3 id="person-groups" class="font-semibold">{{ i18n.t('navGroups') }}</h3>
        <p v-if="!person.groups.length" class="text-sm text-muted-foreground">{{ i18n.t('personNoGroups') }}</p>
        <ul v-else class="flex flex-wrap gap-2">
          <li v-for="group in person.groups" :key="group.id"><Button variant="secondary" size="sm" class="pointer-coarse:h-11" as-child><RouterLink :to="{ name: 'groups', params: { groupId: group.id } }"><bdi>{{ group.name }}</bdi></RouterLink></Button></li>
        </ul>
      </section>

      <section v-if="person.storage" class="grid gap-2" aria-labelledby="person-storage">
        <h3 id="person-storage" class="font-semibold">{{ i18n.t('quotaFiles') }}</h3>
        <ProgressBar :value="person.storage.used.fileBytes" :max="Math.max(1, person.storage.quotas.fileBytes)" :label="i18n.t('quotaFiles')" />
        <p class="text-sm text-muted-foreground tabular-nums">{{ i18n.t('quotaUsed', { used: i18n.formatFileSize(person.storage.used.fileBytes), limit: i18n.formatFileSize(person.storage.quotas.fileBytes) }) }}</p>
      </section>

      <section v-if="person.agents.length" class="grid gap-2" aria-labelledby="person-agents">
        <h3 id="person-agents" class="font-semibold">{{ i18n.t('personAgents') }}</h3>
        <ul class="grid gap-1.5"><li v-for="agent in person.agents" :key="agent.name + agent.connectedAt" class="flex flex-wrap items-center gap-2 text-sm text-muted-foreground"><Badge variant="secondary"><Bot aria-hidden="true" /><bdi>{{ agent.name }}</bdi></Badge>{{ i18n.d(agent.connectedAt, 'date') }}</li></ul>
      </section>
      <MemberActionDialog v-model="asking" :member="person.member" @done="done" />
    </template>
  </div>
</template>
