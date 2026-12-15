<script setup lang="ts">
import { computed, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { toast } from 'vue-sonner'
import { ChevronRight, Pencil, Plus, Trash2 } from '@lucide/vue'
import { hasGroupPermission, canManage, learnerPermissions, newId } from '@testready/shared'
import type { HostedAccount, LearnerGroup, LearnerPermission } from '@testready/shared'
import { HostedRequestError } from '@/app/http'
import { managerLinks } from '@/app/navigation'
import { useRequestTask, type RequestMessage } from '@/app/useRequestTask'
import { useI18nStore } from '@/i18n/store'
import { Alert, AlertDescription } from '@/ui/components/alert'
import { Button } from '@/ui/components/button'
import { Card, CardHeader, CardTitle } from '@/ui/components/card'
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/ui/components/empty'
import { Item, ItemActions, ItemContent, ItemGroup, ItemMedia, ItemTitle } from '@/ui/components/item'
import PageHeader from '@/ui/PageHeader.vue'
import { managerApi } from './api'
import AccessDirectory from './AccessDirectory.vue'
import ConfirmAction from '@/ui/ConfirmAction.vue'
import GroupMembersPanel from './GroupMembersPanel.vue'
import GroupNameDialog from './GroupNameDialog.vue'
import GroupQuotas from './GroupQuotas.vue'
import GrantChecklist from './GrantChecklist.vue'
import { checklist, learnerPresets } from './permissionLabels'
import { domainIcons as domain } from '@/ui/domainIcons'

/** Learner groups beside the selected group's name, roster and learning policy. The group open is part of the address. */
const props = defineProps<{ groups: LearnerGroup[]; actor: HostedAccount; refresh: (signal: AbortSignal) => Promise<void> }>()
const emit = defineEmits<{ change: [group: LearnerGroup] }>()
const i18n = useI18nStore()
const route = useRoute()
const router = useRouter()
const { busy, message, failure, run } = useRequestTask()
const action = ref<'create' | 'rename' | 'delete' | 'policy'>('policy')
const selection = computed(() => typeof route.params.groupId === 'string' ? route.params.groupId : '')
const selected = computed(() => props.groups.find(group => group.id === selection.value))
const canCreate = computed(() => canManage(props.actor, 'groups.create'))
const can = (permission: 'groups.write' | 'groups.members.read' | 'groups.members.write') =>
  !!selected.value && hasGroupPermission(props.actor, selected.value.id, permission)
const error = (area: typeof action.value): RequestMessage | null => {
  if (action.value !== area || !message.value) return null
  if (failure.value?.status === 409) return area === 'create' ? 'managerGroupExists' : area === 'rename' ? 'managerRenameConflict' : 'managerGroupPolicyConflict'
  return message.value
}

function start(area: typeof action.value) {
  action.value = area
  message.value = null
}

/** A conflict means the group changed elsewhere; reload the snapshot so the next attempt starts from current state. */
async function refreshOnConflict<T>(signal: AbortSignal, write: () => Promise<T>) {
  try {
    return await write()
  } catch (error) {
    if (error instanceof HostedRequestError && error.status === 409) await props.refresh(signal)
    throw error
  }
}

function create(name: string, done: () => void) {
  action.value = 'create'
  return run(async signal => {
    const id = newId()
    await managerApi.createGroup(id, name, signal)
    const canReadPolicy = hasGroupPermission(props.actor, id, 'groups.policy.read')
    emit('change', { id, name, permissions: canReadPolicy ? [] : null, permissionRevision: canReadPolicy ? 0 : null, hasAiAssignment: false, quotas: null })
    done()
    toast.success(i18n.t('managerGroupCreated'))
    await router.push(managerLinks.group(id))
  }, 'commonSaveError')
}

function rename(group: LearnerGroup, name: string, done: () => void) {
  action.value = 'rename'
  return run(async signal => {
    await refreshOnConflict(signal, () => managerApi.renameGroup(group.id, group.name, name, signal))
    emit('change', { ...group, name })
    done()
    toast.success(i18n.t('managerGroupRenamed'))
  }, 'commonSaveError')
}

/**
 * Deletes the group; its memberships, permissions and collection audience links go with it, so the workspace snapshot
 * is reloaded. The Worker answers 404 when the group is gone or the actor may no longer delete it.
 */
function deleteGroup(group: LearnerGroup, done: () => void) {
  action.value = 'delete'
  return run(async signal => {
    const deleted = await managerApi.deleteGroup(group.id, signal).then(() => true, (error: unknown) => {
      if (error instanceof HostedRequestError && error.status === 404) return false
      throw error
    })
    if (deleted) await router.push(managerLinks.group())
    await props.refresh(signal)
    if (signal.aborted) return
    if (!deleted) {
      message.value = 'managerGroupDeleteUnavailable'
      return
    }
    done()
    toast.success(i18n.t('managerGroupDeleted', { name: group.name }))
  }, 'commonSaveError')
}

function savePolicy(group: LearnerGroup, grants: LearnerPermission[]) {
  const revision = group.permissionRevision
  if (revision === null) return
  action.value = 'policy'
  return run(async signal => {
    const permissions = learnerPermissions.filter(permission => grants.includes(permission))
    const { permissionRevision } = await refreshOnConflict(signal, () => managerApi.groupPermissions(group.id, permissions, revision, signal))
    emit('change', { ...group, permissions, permissionRevision })
    toast.success(i18n.t('managerSaved'))
  }, 'commonSaveError')
}
</script>

<template>
  <PageHeader :title="i18n.t('managerGroups')" :description="i18n.t('managerGroupsIntro')">
    <GroupNameDialog v-if="canCreate" :title="i18n.t('managerNewGroup')" :description="i18n.t('managerNewGroupHint')" :submit-label="i18n.t('managerCreateGroup')"
      :busy="busy" :error="error('create') && i18n.t(error('create')!)" @open="start('create')" @submit="create">
      <Button type="button"><Plus aria-hidden="true" />{{ i18n.t('managerNewGroup') }}</Button>
    </GroupNameDialog>
  </PageHeader>
  <AccessDirectory :selection="selected?.id" :label="i18n.t('managerGroups')" :back-label="i18n.t('managerBackToGroups')"
    :back-to="managerLinks.group()">
    <template #directory>
      <div class="grid gap-2 p-2">
        <Empty v-if="!groups.length" class="p-4">
          <EmptyHeader>
            <EmptyMedia variant="icon"><domain.group aria-hidden="true" /></EmptyMedia>
            <EmptyTitle class="text-sm">{{ i18n.t(canCreate ? 'managerNoGroupsYet' : 'managerNoVisibleGroups') }}</EmptyTitle>
          </EmptyHeader>
        </Empty>
        <ItemGroup v-else>
          <Item v-for="group in groups" :key="group.id" as-child size="sm" :variant="selection === group.id ? 'muted' : 'default'">
            <RouterLink :to="managerLinks.group(group.id)" :aria-current="selection === group.id ? 'true' : undefined">
              <ItemMedia variant="icon"><domain.group aria-hidden="true" /></ItemMedia>
              <ItemContent class="min-w-0"><ItemTitle class="w-full truncate"><bdi>{{ group.name }}</bdi></ItemTitle></ItemContent>
              <ItemActions><ChevronRight class="size-4 rtl:rotate-180" aria-hidden="true" /></ItemActions>
            </RouterLink>
          </Item>
        </ItemGroup>
      </div>
    </template>
    <article v-if="selected" :key="selected.id" class="grid min-w-0 gap-4">
      <Card>
        <CardHeader class="flex flex-wrap items-center gap-3">
          <span class="flex size-10 shrink-0 items-center justify-center rounded-full bg-muted text-muted-foreground">
            <domain.group class="size-5" aria-hidden="true" />
          </span>
          <CardTitle data-access-heading tabindex="-1" class="min-w-0 flex-1 text-lg wrap-break-word outline-none"><bdi>{{ selected.name }}</bdi></CardTitle>
          <GroupNameDialog v-if="can('groups.write')" :title="i18n.t('managerRenameGroup')" :description="i18n.t('managerRenameGroupHint')"
            :submit-label="i18n.t('managerRenameGroup')" :current="selected.name" :busy="busy" :error="error('rename') && i18n.t(error('rename')!)"
            @open="start('rename')" @submit="(name, done) => selected && rename(selected, name, done)">
            <Button variant="outline" size="sm" type="button" :disabled="busy"><Pencil aria-hidden="true" />{{ i18n.t('managerRenameGroup') }}</Button>
          </GroupNameDialog>
          <ConfirmAction v-if="can('groups.write')" :title="i18n.t('managerDeleteGroup')" :target="selected.name" :description="i18n.t('managerDeleteGroupEffect')"
            :confirm-label="i18n.t('managerDeleteGroup')" destructive :busy="busy" :error="error('delete') && i18n.t(error('delete')!)"
            @update:open="value => value && start('delete')" @confirm="done => selected && deleteGroup(selected, done)">
            <Button variant="destructive" size="sm" type="button" :disabled="busy"><Trash2 aria-hidden="true" />{{ i18n.t('managerDeleteGroup') }}</Button>
          </ConfirmAction>
        </CardHeader>
      </Card>
      <Alert v-if="selected.hasAiAssignment">
        <domain.modelProfile aria-hidden="true" />
        <AlertDescription>{{ i18n.t('permissionGroupAiProfile') }}</AlertDescription>
      </Alert>
      <GroupMembersPanel v-if="can('groups.members.read') || can('groups.members.write')" :group="selected" :actor="actor"
        :can-read-roster="can('groups.members.read')" :editable="can('groups.members.write')" />
      <GroupQuotas v-if="actor.role === 'owner'" :group="selected" @change="group => emit('change', group)" />
      <GrantChecklist v-if="selected.permissions !== null" :title="i18n.t('groupPermissions')"
        :description="i18n.t(actor.role === 'owner' ? 'managerGroupScope' : 'managerOwnerEditsPolicy')" :sections="checklist(learnerPermissions)"
        :presets="learnerPresets" :saved="selected.permissions" :busy="busy" :read-only="actor.role !== 'owner'"
        :error="error('policy') && i18n.t(error('policy')!)" @save="grants => selected && savePolicy(selected, grants)" />
    </article>
    <Empty v-else class="border">
      <EmptyHeader>
        <EmptyMedia variant="icon"><domain.group aria-hidden="true" /></EmptyMedia>
        <EmptyTitle>{{ i18n.t(selection ? 'managerGroupMissing' : 'managerPickGroup') }}</EmptyTitle>
        <EmptyDescription>{{ i18n.t(selection ? 'managerGroupMissingHint' : 'managerPickGroupHint') }}</EmptyDescription>
      </EmptyHeader>
    </Empty>
  </AccessDirectory>
</template>
