<script setup lang="ts">
import { computed, onMounted, ref, shallowRef, useId, useTemplateRef } from 'vue'
import { useRouter } from 'vue-router'
import { toast } from 'vue-sonner'
import { peopleLimits, type GroupDetail, type GroupMember, type Member } from '@testready/shared'
import { useOrganization } from '@/app/organization'
import { usePagedList } from '@/app/paging'
import { useRequestTask } from '@/app/useRequestTask'
import { useI18nStore } from '@/i18n/store'
import BackLink from '@/ui/BackLink.vue'
import ConfirmAction from '@/ui/ConfirmAction.vue'
import LoadingState from '@/ui/LoadingState.vue'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import { Button } from '@/ui/components/button'
import { Input } from '@/ui/components/input'
import { peopleApi } from './api'
import FindPerson from './FindPerson.vue'
import GiveRoleDialog from './GiveRoleDialog.vue'
import HeldRoles from './HeldRoles.vue'
import StatusBadge from './StatusBadge.vue'

/** One group: the roles it gives, and who is in it. */
const props = defineProps<{ groupId: string }>()
const emit = defineEmits<{ changed: [] }>()
const i18n = useI18nStore()
const router = useRouter()
const id = useId()
const organization = useOrganization()
const detail = shallowRef<GroupDetail>()
const roles = useTemplateRef('roles')
const reading = useRequestTask()
const { busy, message, run } = useRequestTask()
const members = usePagedList('items', (cursor, signal) => peopleApi.groupMembers(props.groupId, cursor, signal))
const name = ref('')
const load = () => reading.run(async signal => {
  const read = await peopleApi.group(props.groupId, signal)
  if (signal.aborted) return
  detail.value = read
  name.value = read.group.name
  if (read.members) members.show(read.members)
}, 'requestLoadFailed')
onMounted(load)
const may = computed(() => new Set(detail.value?.group.can))

const rename = () => run(async signal => {
  const group = await peopleApi.renameGroup(detail.value!.group, name.value.trim(), signal)
  if (signal.aborted) return
  detail.value = { ...detail.value!, group }
  emit('changed')
  toast.success(i18n.t('managerSaved'))
}, 'commonSaveError')
const remove = (done: () => void) => run(async signal => {
  await peopleApi.deleteGroup(props.groupId, signal)
  if (signal.aborted) return
  done()
  emit('changed')
  await router.replace({ name: 'groups', params: { groupId: '' } })
}, 'commonSaveError')

const add = (person: Pick<Member, 'id' | 'name'>) => run(async signal => {
  await peopleApi.addToGroup(props.groupId, person.id, signal)
  if (signal.aborted) return
  toast.success(i18n.t('groupAdded', { name: person.name }))
  if (may.value.has('groups.members.read')) await members.load()
}, 'commonSaveError')
const take = (person: GroupMember) => run(async signal => {
  await peopleApi.takeFromGroup(props.groupId, person.id, signal)
  if (signal.aborted) return
  toast.success(i18n.t('groupTaken', { name: person.name }), { action: { label: i18n.t('commonUndo'), onClick: () => void add(person) } })
  await members.load()
}, 'commonSaveError')
</script>

<template>
  <div class="grid gap-6">
    <BackLink class="lg:hidden" :to="{ name: 'groups', params: { groupId: '' } }" :label="i18n.t('navGroups')" />
    <WorkspaceNotice v-if="reading.message.value" tone="error" :text="i18n.t(reading.failure.value?.status === 404 ? 'groupUnavailable' : reading.message.value)"><Button variant="outline" size="sm" @click="load">{{ i18n.t('commonRetry') }}</Button></WorkspaceNotice>
    <LoadingState v-else-if="!detail" />
    <template v-if="detail">
      <form v-if="may.has('groups.write')" class="flex flex-wrap items-end gap-2" @submit.prevent="name.trim() && rename()">
        <div class="grid min-w-0 flex-1 basis-48 gap-1.5">
          <label :for="`${id}-name`" class="text-sm font-medium">{{ i18n.t('managerGroupName') }}</label>
          <Input :id="`${id}-name`" v-model="name" dir="auto" :maxlength="peopleLimits.groupName" :disabled="busy" />
        </div>
        <Button v-if="name.trim() !== detail.group.name" type="submit" :disabled="busy || !name.trim()">{{ i18n.t('managerRenameGroup') }}</Button>
        <ConfirmAction v-else destructive :title="i18n.t('managerDeleteGroup')" :target="detail.group.name" :description="i18n.t('groupDeleteEffect')" :confirm-label="i18n.t('managerDeleteGroup')" :busy="busy" :error="message && i18n.t(message)" @confirm="remove">
          <Button type="button" variant="ghost" class="text-destructive" :disabled="busy">{{ i18n.t('managerDeleteGroup') }}</Button>
        </ConfirmAction>
      </form>
      <h2 v-else class="text-xl font-semibold"><bdi>{{ detail.group.name }}</bdi></h2>
      <WorkspaceNotice v-if="message" tone="error" :text="i18n.t(message)" />

      <section v-if="detail.access" class="grid gap-2" aria-labelledby="group-roles">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <h3 id="group-roles" class="font-semibold">{{ i18n.t('groupRoles') }}</h3>
          <GiveRoleDialog v-if="organization.may('access.assign')" :to="{ id: groupId, kind: 'group', name: detail.group.name }" @given="roles?.load()" />
        </div>
        <HeldRoles ref="roles" :holder="groupId" :first="detail.access" :read="(cursor, signal) => peopleApi.groupAccess(groupId, cursor, signal)" :empty="i18n.t('groupRolesNone')" />
      </section>

      <section class="grid gap-3" aria-labelledby="group-members">
        <h3 id="group-members" class="font-semibold">{{ i18n.t('managerGroupMembers') }}</h3>
        <FindPerson v-if="detail.enrol && organization.may('members.read')" :label="i18n.t('groupAddPerson')" :without="members.rows.value?.map(person => person.id) ?? []" :disabled="busy" @pick="add" />
        <p v-if="!detail.members" class="text-sm text-muted-foreground">{{ i18n.t('managerRosterHidden') }}</p>
        <p v-else-if="!members.rows.value?.length" class="text-sm text-muted-foreground">{{ i18n.t('groupEmpty') }}</p>
        <TransitionGroup v-else tag="ul" class="relative divide-y" enter-active-class="transition duration-200 ease-out-strong" enter-from-class="opacity-0" leave-active-class="absolute w-full transition duration-150" leave-to-class="opacity-0" move-class="transition duration-200 ease-out-strong">
          <li v-for="person in members.rows.value" :key="person.id" class="flex min-h-13 items-center gap-3 py-2">
            <span class="grid min-w-0 flex-1"><bdi class="font-medium wrap-anywhere">{{ person.name }}</bdi><span v-if="person.email" class="truncate text-sm text-muted-foreground" dir="ltr">{{ person.email }}</span></span>
            <StatusBadge v-if="person.status !== 'active'" :status="person.status" />
            <Button v-if="may.has('groups.members.write')" type="button" variant="ghost" size="sm" class="pointer-coarse:h-11" :disabled="busy" :aria-label="i18n.t('managerRemoveMember', { member: person.name })" @click="take(person)">{{ i18n.t('managerRemoveGroupMember') }}</Button>
          </li>
        </TransitionGroup>
        <Button v-if="members.cursor.value" type="button" variant="outline" size="sm" class="justify-self-start" @click="members.more">{{ i18n.t('savedMore') }}</Button>
      </section>
    </template>
  </div>
</template>
