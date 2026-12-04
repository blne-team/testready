<script setup lang="ts">
import { computed, ref, useId } from 'vue'
import { ChevronRight, Plus, UsersRound } from '@lucide/vue'
import { UserGroupIcon } from '@heroicons/vue/24/outline'
import { Button } from '@/ui/components/button'
import { CardHeader, CardTitle } from '@/ui/components/card'
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/ui/components/empty'
import { Item, ItemActions, ItemContent, ItemGroup, ItemMedia, ItemTitle } from '@/ui/components/item'
import { hasGroupPermission, hasPermission, learnerPermissions } from '@testready/shared'
import type { AccountPermission, HostedAccount, LearnerGroup } from '@testready/shared'
import { manager } from './api'
import { HostedRequestError } from '@/app/http'
import { useManagerTask } from '@/app/useManagerTask'
import { useI18nStore } from '@/i18n/store'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import AccessDirectory from './AccessDirectory.vue'
import PermissionEditor from './PermissionEditor.vue'
import GroupMembersPanel from './GroupMembersPanel.vue'

const props = defineProps<{ groups: LearnerGroup[]; actor: HostedAccount; refresh: (signal: AbortSignal) => Promise<void> }>()
const emit = defineEmits<{ change: [group: LearnerGroup]; denied: [] }>()
const i18n = useI18nStore()
const { busy, message, run } = useManagerTask(() => emit('denied'))
const nameId = useId()
const renameId = useId()
const name = ref('')
const newName = ref('')
const renaming = ref(false)
const renameMessage = ref<string | null>(null)
const selection = ref('')
const creating = computed(() => selection.value === 'new')
const selected = computed(() => props.groups.find(group => group.id === selection.value))
const canReadRoster = computed(() => !!selected.value && hasGroupPermission(props.actor, selected.value.id, 'groups.members.read'))
const canEnroll = computed(() => !!selected.value && hasGroupPermission(props.actor, selected.value.id, 'groups.members.write'))
const notice = computed(() => {
  if (message.value === 'savedLoadError') return 'managerUpdateError'
  if (message.value === 'managerConflict') return creating.value ? 'managerGroupExists' : 'managerGroupPolicyConflict'
  return message.value
})

function select(id = '') {
  message.value = null
  name.value = ''
  renaming.value = false
  renameMessage.value = null
  selection.value = id
}

function rename(group: LearnerGroup) {
  const title = newName.value.trim()
  if (!title || title === group.name) return
  return run(async signal => {
    try {
      await manager(signal).renameGroup(group.id, group.name, title)
    } catch (error) {
      if (error instanceof HostedRequestError && error.status === 409) await props.refresh(signal)
      throw error
    }
    emit('change', { ...group, name: title })
    renaming.value = false
    renameMessage.value = i18n.t('managerGroupRenamed')
  })
}

function create() {
  const title = name.value.trim()
  if (!title) return
  return run(async signal => {
    const id = crypto.randomUUID()
    await manager(signal).createGroup(id, title)
    const canReadPolicy = hasGroupPermission(props.actor, id, 'groups.policy.read')
    emit('change', { id, name: title, permissions: canReadPolicy ? [] : null, permissionRevision: canReadPolicy ? 0 : null, hasAiAssignment: false })
    name.value = ''
    selection.value = id
  }, 'managerGroupCreated')
}

function save(group: LearnerGroup, grants: AccountPermission[]) {
  if (group.permissionRevision === null) return
  return run(async signal => {
    const permissions = learnerPermissions.filter(permission => grants.includes(permission))
    try {
      await manager(signal).groupPermissions(group.id, permissions, group.permissionRevision!)
    } catch (error) {
      if (error instanceof HostedRequestError && error.status === 409) await props.refresh(signal)
      throw error
    }
    emit('change', { ...group, permissions, permissionRevision: group.permissionRevision! + 1 })
  }, 'managerSaved')
}
</script>

<template>
  <AccessDirectory :selection="creating ? selection : selected?.id" :label="i18n.t('managerGroups')"
    :back-label="i18n.t('managerBackToGroups')" :busy="busy" @back="select()">
    <template #directory>
      <CardHeader class="flex flex-row items-center justify-between gap-3 border-b py-4">
        <CardTitle tabindex="-1">{{ i18n.t('managerGroups') }}</CardTitle>
        <Button v-if="hasPermission(actor, 'groups.create')" variant="outline" size="sm" type="button" :disabled="busy"
          :aria-current="creating ? 'true' : undefined" @click="select('new')">
          <Plus aria-hidden="true" />{{ i18n.t('managerNewGroup') }}
        </Button>
      </CardHeader>
      <div class="grid gap-2 p-2">
        <p v-if="!groups.length" class="px-2 py-3 text-sm text-muted-foreground">
          {{ i18n.t(hasPermission(actor, 'groups.create') ? 'managerNoGroupsYet' : 'managerNoVisibleGroups') }}
        </p>
        <ItemGroup v-else>
          <Item v-for="group in groups" :key="group.id" as-child size="sm" :variant="selection === group.id ? 'muted' : 'default'">
            <button type="button" :disabled="busy" :aria-current="selection === group.id ? 'true' : undefined" @click="select(group.id)">
              <ItemMedia variant="icon"><UsersRound aria-hidden="true" /></ItemMedia>
              <ItemContent class="min-w-0"><ItemTitle class="w-full truncate"><bdi>{{ group.name }}</bdi></ItemTitle></ItemContent>
              <ItemActions><ChevronRight class="size-4 rtl:rotate-180" aria-hidden="true" /></ItemActions>
            </button>
          </Item>
        </ItemGroup>
      </div>
    </template>
    <template #default="{ back }">
      <article v-if="creating" class="access-card">
        <header class="access-profile">
          <UserGroupIcon class="access-profile-icon" aria-hidden="true" />
          <h2 data-access-heading tabindex="-1">{{ i18n.t('managerNewGroup') }}</h2>
        </header>
        <form class="access-section workspace-stack" @submit.prevent="create">
          <p class="workspace-hint">{{ i18n.t('managerNewGroupHint') }}</p>
          <label class="workspace-field" :for="nameId">
            {{ i18n.t('managerGroupName') }}
            <input :id="nameId" v-model="name" class="input-outlined" required maxlength="100" :disabled="busy" />
          </label>
          <WorkspaceNotice v-if="notice" tone="error" :text="i18n.t(notice)" />
          <div class="workspace-actions">
            <button type="submit" class="btn-filled" :disabled="busy || !name.trim()">{{ i18n.t('managerCreateGroup') }}</button>
            <button type="button" class="btn-text" :disabled="busy" @click="back">{{ i18n.t('practiceCancel') }}</button>
          </div>
        </form>
      </article>
      <article v-else-if="selected" :key="selected.id" class="access-card">
        <header class="access-profile">
          <UserGroupIcon class="access-profile-icon" aria-hidden="true" />
          <div class="min-w-0">
            <h2 data-access-heading tabindex="-1"><bdi>{{ selected.name }}</bdi></h2>
            <p class="workspace-hint">{{ i18n.t('managerGroupScope') }}</p>
            <p v-if="selected.hasAiAssignment" class="workspace-hint">{{ i18n.t('permissionGroupAiProfile') }}</p>
          </div>
        </header>
        <div v-if="notice === 'managerGroupCreated'" class="access-section">
          <WorkspaceNotice :text="i18n.t('managerGroupCreated')" />
        </div>
        <section v-if="hasGroupPermission(actor, selected.id, 'groups.write')" class="access-section">
          <button v-if="!renaming" class="btn-outlined" type="button" :disabled="busy"
            @click="newName = selected.name; renaming = true; message = null; renameMessage = null">
            {{ i18n.t('managerRenameGroup') }}
          </button>
          <form v-else class="workspace-stack" @submit.prevent="rename(selected)">
            <label :for="renameId" class="workspace-field">
              {{ i18n.t('managerGroupName') }}
              <input :id="renameId" v-model="newName" class="input-outlined" maxlength="100" required :disabled="busy" />
            </label>
            <WorkspaceNotice v-if="message" tone="error" :text="i18n.t(message === 'managerConflict' ? 'managerRenameConflict' : 'managerUpdateError')" />
            <div class="workspace-actions">
              <button class="btn-filled" type="submit" :disabled="busy || !newName.trim() || newName.trim() === selected.name">{{ i18n.t('managerRenameGroup') }}</button>
              <button class="btn-text" type="button" :disabled="busy" @click="renaming = false; message = null">{{ i18n.t('practiceCancel') }}</button>
            </div>
          </form>
          <WorkspaceNotice v-if="renameMessage" class="access-spaced" :text="renameMessage" />
        </section>
        <GroupMembersPanel v-if="canReadRoster || canEnroll" :group="selected" :actor="actor"
          :can-read-roster="canReadRoster" :editable="canEnroll" @denied="emit('denied')" />
        <PermissionEditor v-if="selected.permissions !== null" :permissions="selected.permissions" :busy="busy" :read-only="actor.role !== 'owner'"
          :message="notice === 'managerGroupCreated' || renaming ? null : notice" @save="grants => selected && save(selected, grants)" />
      </article>
      <Empty v-else class="border">
        <EmptyHeader>
          <EmptyMedia variant="icon"><UsersRound aria-hidden="true" /></EmptyMedia>
          <EmptyTitle>{{ i18n.t('managerPickGroup') }}</EmptyTitle>
          <EmptyDescription>{{ i18n.t('managerPickGroupHint') }}</EmptyDescription>
        </EmptyHeader>
      </Empty>
    </template>
  </AccessDirectory>
</template>
