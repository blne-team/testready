<script setup lang="ts">
import { computed, ref, useId, watch } from 'vue'
import { PlusIcon, ShieldCheckIcon, UserCircleIcon } from '@heroicons/vue/24/outline'
import { hasGroupPermission, hasPermission, learnerPermissions } from '@exameow/shared'
import type { AccountAction, AccountPermission, HostedAccount, LearnerGroup, LearnerPermission, ManagedAccount, ManagedCollection } from '@exameow/shared'
import { manager } from '@/api/manager'
import { useManagerTask } from '@/composables/useManagerTask'
import { useI18nStore } from '@/stores/i18n'
import WorkspaceNotice from '@/components/workspace/WorkspaceNotice.vue'
import AccountBadges from './AccountBadges.vue'
import AccountActions from './AccountActions.vue'
import PermissionEditor from './PermissionEditor.vue'
import GroupDelegationEditor from './GroupDelegationEditor.vue'
import CollectionDelegationEditor from './CollectionDelegationEditor.vue'

const props = defineProps<{ row: ManagedAccount; actor: HostedAccount; groups: LearnerGroup[]; collections: ManagedCollection[]; loading: boolean }>()
const emit = defineEmits<{ change: [account: ManagedAccount]; 'busy-change': [busy: boolean]; denied: [] }>()
const i18n = useI18nStore()
const { busy, message, run } = useManagerTask(() => emit('denied'))
watch(busy, value => emit('busy-change', value), { flush: 'sync' })
const editingDelegation = ref(false)
const editingCollectionDelegation = ref(false)
const locked = computed(() => busy.value || props.loading || editingDelegation.value || editingCollectionDelegation.value)
const feedback = ref<'membership' | 'permissions' | 'action'>('membership')
const notice = computed(() => message.value === 'savedLoadError' ? 'managerUpdateError' : message.value)
const groupToAdd = ref('')
const groupInputId = useId()

const isCurrent = computed(() => props.row.id === props.actor.id)
const isOwner = computed(() => props.actor.role === 'owner')
const canManageAccount = computed(() => !isCurrent.value &&
  (props.row.role === 'learner' || (isOwner.value && props.row.role === 'manager')))
const memberships = computed(() => props.groups.filter(group => props.row.groupIds?.includes(group.id)))
function canManageMembership(groupId: string) {
  return canManageAccount.value && hasGroupPermission(props.actor, groupId, 'groups.members.write')
}
const availableGroups = computed(() => props.groups.filter(group => canManageMembership(group.id) && !props.row.groupIds?.includes(group.id)))
const inheritedGrants = computed(() => {
  const grants: Partial<Record<LearnerPermission, string[]>> = {}
  for (const group of memberships.value) for (const permission of group.permissions ?? []) {
    (grants[permission] ??= []).push(group.name)
  }
  return grants
})
const grantsComplete = computed(() => props.row.groupIds !== null && memberships.value.length === props.row.groupIds.length &&
  memberships.value.every(group => group.permissions !== null))

const collectionChoice = ref('')
const collectionResult = computed(() => {
  const collection = props.collections.find(row => row.id === collectionChoice.value)
  if (!collection) return
  if (props.row.disabled) return 'permissionCollectionAccountSuspended'
  if (collection.status !== 'published') return 'permissionCollectionUnpublished'
  if (collection.audience === 'signed_in') return 'permissionCollectionEligible'
  if (!collection.groupIds || !props.row.groupIds) return 'permissionCollectionHidden'
  return collection.groupIds.some(id => props.row.groupIds!.includes(id)) ? 'permissionCollectionEligible' : 'permissionCollectionOutside'
})

function changeMembership(groupId: string, add: boolean) {
  if (!groupId || locked.value || !props.row.groupIds) return
  feedback.value = 'membership'
  return run(async signal => {
    const row = props.row
    await manager(signal).membership(groupId, row.id, add)
    const groupIds = add ? [...row.groupIds!, groupId] : row.groupIds!.filter(id => id !== groupId)
    emit('change', { ...row, groupIds })
    if (add) groupToAdd.value = ''
  }, 'managerSaved')
}

function savePermissions(permissions: AccountPermission[]) {
  const row = props.row
  if (row.accessRevision === null) return
  const revision = row.accessRevision
  feedback.value = 'permissions'
  return run(async signal => {
    await manager(signal).permissions(row.id, permissions, revision)
    emit('change', { ...row, permissions, accessRevision: revision + 1 })
  }, 'managerSaved')
}

async function changeAccount(action: AccountAction, done: () => void) {
  const row = props.row
  const roleChange = action === 'grant_manager' || action === 'remove_manager'
  if (roleChange && row.accessRevision === null) return
  feedback.value = 'action'
  await run(async signal => {
    await manager(signal).account(row.id, action, roleChange ? row.accessRevision! : undefined)
    const accessRevision = row.accessRevision === null ? null : row.accessRevision + 1
    if (action === 'grant_manager') {
      emit('change', { ...row, accessRevision, role: 'manager' })
    } else if (action === 'remove_manager') {
      emit('change', { ...row, accessRevision, role: 'learner', groupDelegations: row.groupDelegations === null ? null : [],
        collectionDelegations: row.collectionDelegations === null ? null : [], permissions: row.permissions === null ? null : learnerPermissions.filter(permission => row.permissions!.includes(permission)) })
    } else if (action === 'suspend' || action === 'reactivate') {
      emit('change', { ...row, disabled: action === 'suspend' })
    }
    done()
  }, 'managerSaved')
}
</script>

<template>
  <article class="access-card">
    <header class="access-profile">
      <UserCircleIcon class="access-profile-icon" aria-hidden="true" />
      <div class="min-w-0">
        <h2 data-access-heading tabindex="-1"><bdi>{{ row.email ?? row.id }}</bdi></h2>
        <p v-if="row.email" class="workspace-meta"><bdi>{{ row.id }}</bdi></p>
        <AccountBadges :role="row.role" :disabled="row.disabled" :current="isCurrent" />
      </div>
    </header>

    <section v-if="row.groupIds !== null" class="access-section">
      <h3>{{ i18n.t('managerMemberships') }}</h3>
      <p class="workspace-hint">{{ i18n.t('managerMembershipsHint') }}</p>
      <ul v-if="memberships.length" class="access-memberships">
        <li v-for="group in memberships" :key="group.id">
          <bdi>{{ group.name }}</bdi>
          <button v-if="canManageMembership(group.id)" type="button" class="btn-text access-remove" :disabled="locked"
            :aria-label="i18n.t('managerRemoveFromGroup', { group: group.name })" @click="changeMembership(group.id, false)">
            {{ i18n.t('managerRemoveGroupMember') }}
          </button>
        </li>
      </ul>
      <p v-else class="access-spaced text-sm">{{ i18n.t('managerNoMemberships') }}</p>
      <form v-if="canManageAccount && !row.disabled && availableGroups.length" class="access-inline-form access-spaced"
        @submit.prevent="changeMembership(groupToAdd, true)">
        <label class="sr-only" :for="groupInputId">{{ i18n.t('managerSelectGroup') }}</label>
        <select :id="groupInputId" v-model="groupToAdd" class="input-outlined" :disabled="locked">
          <option disabled value="">{{ i18n.t('managerSelectGroup') }}</option>
          <option v-for="group in availableGroups" :key="group.id" :value="group.id">{{ group.name }}</option>
        </select>
        <button class="btn-outlined" type="submit" :disabled="locked || !groupToAdd">
          <PlusIcon class="size-4" aria-hidden="true" />{{ i18n.t('managerAddMembership') }}
        </button>
      </form>
      <WorkspaceNotice v-if="feedback === 'membership' && notice" class="access-spaced"
        :tone="notice === 'managerSaved' ? 'info' : 'error'" :text="i18n.t(notice)" />
    </section>

    <div v-if="row.role === 'owner' && row.permissions !== null" class="access-section access-owner">
      <ShieldCheckIcon class="size-5 shrink-0" aria-hidden="true" />
      <div>
        <h3>{{ i18n.t('workspacePermissions') }}</h3>
        <p class="workspace-hint">{{ i18n.t('managerOwnerAccess') }}</p>
      </div>
    </div>
    <PermissionEditor v-else-if="row.permissions !== null" :permissions="row.permissions" account :management="row.role === 'manager'" :busy="locked"
      :read-only="!isOwner" :group-grants="inheritedGrants" :grants-complete="grantsComplete"
      :message="feedback === 'permissions' ? notice : null" @save="savePermissions" />

    <section v-if="collections.length" class="access-section workspace-stack">
      <label class="workspace-field">
        {{ i18n.t('permissionCheckCollection') }}
        <select v-model="collectionChoice" class="input-outlined">
          <option disabled value="">{{ i18n.t('permissionPickCollection') }}</option>
          <option v-for="collection in collections" :key="collection.id" :value="collection.id">{{ collection.title }}</option>
        </select>
      </label>
      <p v-if="collectionResult" class="workspace-hint" role="status">{{ i18n.t(collectionResult) }}</p>
    </section>

    <GroupDelegationEditor v-if="row.role === 'manager' && row.groupDelegations !== null" :account="row" :groups="groups" :locked="busy || loading || editingCollectionDelegation" :read-only="!isOwner"
      @change="(groupDelegations, accessRevision) => emit('change', { ...row, groupDelegations, accessRevision })"
      @busy-change="editingDelegation = $event; emit('busy-change', $event)" @denied="emit('denied')" />

    <CollectionDelegationEditor v-if="row.role === 'manager' && isOwner && collections.length" :account="row" :collections="collections"
      :locked="busy || loading || editingDelegation" @change="(collectionDelegations, accessRevision) => emit('change', { ...row, collectionDelegations, accessRevision })"
      @busy-change="editingCollectionDelegation = $event; emit('busy-change', $event)" @denied="emit('denied')" />

    <AccountActions v-if="canManageAccount" :row="row" :owner="isOwner" :busy="locked"
      :can-change-status="hasPermission(actor, 'accounts.status.write')" :can-revoke="hasPermission(actor, 'accounts.sessions.revoke')"
      :message="feedback === 'action' ? notice : null" @confirm="changeAccount" />
  </article>
</template>
