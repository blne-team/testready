<script setup lang="ts">
import { computed, ref, useId, watch } from 'vue'
import { useRouter } from 'vue-router'
import { toast } from 'vue-sonner'
import { peopleLimits, type GroupMember, type Member } from '@testready/shared'
import { useKept, useList, useRead, useSave } from '@/app/requests/data'
import { useOrganization } from '@/app/access/organization'
import MoreRows from '@/app/requests/MoreRows.vue'
import ReadState from '@/app/requests/ReadState.vue'
import PageSection from '@/ui/page/PageSection.vue'
import MovingList from '@/ui/lists/MovingList.vue'
import { useI18nStore } from '@/i18n/store'
import BackLink from '@/ui/page/BackLink.vue'
import ConfirmAction from '@/ui/controls/ConfirmAction.vue'
import WorkspaceNotice from '@/ui/notices/WorkspaceNotice.vue'
import { Button } from '@/ui/components/button'
import { Input } from '@/ui/components/input'
import { peopleApi } from '../api'
import FindPerson from '../people/FindPerson.vue'
import GiveRoleDialog from '../roles/GiveRoleDialog.vue'
import HeldRoles from '../roles/HeldRoles.vue'
import StatusBadge from '../people/StatusBadge.vue'

/** One group: the roles it gives, and who is in it. */
const props = defineProps<{ groupId: string }>()
const i18n = useI18nStore()
const router = useRouter()
const id = useId()
const organization = useOrganization()
const kept = useKept()
const { value: detail, message: unread, failure, retry } = useRead(() => peopleApi.group(props.groupId))
const members = useList(() => peopleApi.groupMembers(props.groupId), { first: () => detail.value?.members })
const may = computed(() => new Set(detail.value?.group.can))
const name = ref('')
watch(() => detail.value?.group.name, called => { name.value = called ?? '' }, { immediate: true })

/** One change to the group at a time, and what is said or done once it is made. */
interface Change { run: (signal: AbortSignal) => Promise<unknown>; then: () => unknown }
const { busy, message, save } = useSave((change: Change, signal) => change.run(signal), { onSaved: (_answer, change) => change.then() })
const rename = () => save({ run: signal => peopleApi.renameGroup(detail.value!.group, name.value.trim(), signal), then: () => toast.success(i18n.t('managerSaved')) })
const remove = (done: () => void) => save({
  run: signal => peopleApi.deleteGroup(props.groupId, signal),
  async then() {
    done()
    await router.replace({ name: 'groups', params: { groupId: '' } })
    await kept.drop(peopleApi.group(props.groupId))
  },
})
const add = (person: Pick<Member, 'id' | 'name'>) => save({ run: signal => peopleApi.addToGroup(props.groupId, person.id, signal), then: () => toast.success(i18n.t('groupAdded', { name: person.name })) })
const take = (person: GroupMember) => save({
  run: signal => peopleApi.takeFromGroup(props.groupId, person.id, signal),
  then: () => toast.success(i18n.t('groupTaken', { name: person.name }), { action: { label: i18n.t('commonUndo'), onClick: () => add(person) } }),
})
</script>

<template>
  <div class="grid gap-6">
    <BackLink class="lg:hidden" :to="{ name: 'groups', params: { groupId: '' } }" :label="i18n.t('navGroups')" />
    <ReadState v-slot="{ value: read }" :value="detail" :message="failure?.status === 404 ? 'groupUnavailable' : unread" @retry="retry">
      <form v-if="may.has('groups.write')" class="flex flex-wrap items-end gap-2" @submit.prevent="name.trim() && rename()">
        <div class="grid min-w-0 flex-1 basis-48 gap-1.5">
          <label :for="`${id}-name`" class="text-sm font-medium">{{ i18n.t('managerGroupName') }}</label>
          <Input :id="`${id}-name`" v-model="name" dir="auto" :maxlength="peopleLimits.groupName" :disabled="busy" />
        </div>
        <Button v-if="name.trim() !== read.group.name" type="submit" :disabled="busy || !name.trim()">{{ i18n.t('managerRenameGroup') }}</Button>
        <ConfirmAction v-else destructive :title="i18n.t('managerDeleteGroup')" :target="read.group.name" :description="i18n.t('groupDeleteEffect')" :confirm-label="i18n.t('managerDeleteGroup')" :busy="busy" :error="message && i18n.t(message)" @confirm="remove">
          <Button type="button" variant="ghost" class="text-destructive" :disabled="busy">{{ i18n.t('managerDeleteGroup') }}</Button>
        </ConfirmAction>
      </form>
      <h2 v-else class="text-xl font-semibold"><bdi>{{ read.group.name }}</bdi></h2>
      <WorkspaceNotice v-if="message" tone="error" :text="i18n.t(message)" />

      <PageSection v-if="read.access" panel :title="i18n.t('groupRoles')">
        <template #actions><GiveRoleDialog v-if="organization.may('access.assign')" :to="{ id: groupId, kind: 'group', name: read.group.name }" /></template>
        <HeldRoles :holder="groupId" :first="read.access" :list="peopleApi.groupAccess(groupId)" :empty="i18n.t('groupRolesNone')" />
      </PageSection>

      <PageSection panel :title="i18n.t('managerGroupMembers')">
        <FindPerson v-if="read.enrol && organization.may('members.read')" :label="i18n.t('groupAddPerson')" :without="members.rows.value?.map(person => person.id) ?? []" :disabled="busy" @pick="add" />
        <p v-if="!read.members" class="text-sm text-muted-foreground">{{ i18n.t('managerRosterHidden') }}</p>
        <p v-else-if="!members.rows.value?.length" class="text-sm text-muted-foreground">{{ i18n.t('groupEmpty') }}</p>
        <MovingList v-else>
          <li v-for="person in members.rows.value" :key="person.id" class="flex min-h-13 items-center gap-3 py-2">
            <span class="grid min-w-0 flex-1"><span class="font-medium wrap-anywhere"><bdi>{{ person.name }}</bdi></span><span v-if="person.email" class="truncate text-sm text-muted-foreground" dir="ltr">{{ person.email }}</span></span>
            <StatusBadge v-if="person.status !== 'active'" :status="person.status" />
            <Button v-if="may.has('groups.members.write')" type="button" variant="ghost" size="sm" class="pointer-coarse:h-11" :disabled="busy" :aria-label="i18n.t('managerRemoveMember', { member: person.name })" @click="take(person)">{{ i18n.t('managerRemoveGroupMember') }}</Button>
          </li>
        </MovingList>
        <MoreRows :list="members" />
      </PageSection>
    </ReadState>
  </div>
</template>
