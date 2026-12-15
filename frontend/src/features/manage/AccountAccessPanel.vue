<script setup lang="ts">
import { computed, ref, useId, watch } from 'vue'
import { managerLinks } from '@/app/navigation'
import { toast } from 'vue-sonner'
import { Plus, ShieldCheck } from '@lucide/vue'
import { hasGroupPermission, canManage, learnerPermissions, managerPermissions, mayManageAccount } from '@testready/shared'
import type { AccountAction, HostedAccount, LearnerGroup, LearnerPermission, ManagedAccount, ManagedCollection, ManagerPermission } from '@testready/shared'
import type { TextKey } from '@/i18n/messages'
import { useRequestTask, type RequestMessage } from '@/app/useRequestTask'
import { useI18nStore } from '@/i18n/store'
import { Alert, AlertDescription, AlertTitle } from '@/ui/components/alert'
import { Button } from '@/ui/components/button'
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/ui/components/card'
import { Field, FieldDescription, FieldLabel } from '@/ui/components/field'
import { Item, ItemActions, ItemContent, ItemGroup, ItemMedia, ItemTitle } from '@/ui/components/item'
import { NativeSelect, NativeSelectOption } from '@/ui/components/native-select'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import { managerApi } from './api'
import AccountActions from './AccountActions.vue'
import AccountLinkDialog from './AccountLinkDialog.vue'
import AccountDangerZone from './AccountDangerZone.vue'
import AccountAiAllowance from './AccountAiAllowance.vue'
import AccountQuotas from './AccountQuotas.vue'
import AccountBadges from './AccountBadges.vue'
import CollectionDelegationEditor from './CollectionDelegationEditor.vue'
import ConfirmAction from '@/ui/ConfirmAction.vue'
import GroupDelegationEditor from './GroupDelegationEditor.vue'
import GrantChecklist from './GrantChecklist.vue'
import { checklist, staffPermissionSections, staffPresets } from './permissionLabels'
import { domainIcons as domain } from '@/ui/domainIcons'

/**
 * One account: identity and status with the actions the actor may take (for an invited account a new invitation link, for
 * an active one a recovery link), group memberships with an audience check for
 * a collection, direct learning grants, the daily tutor allowance, for managers their site-wide, group and collection staff grants, and last the
 * danger zone (revoke an invitation, suspend, delete). Fields the actor cannot read arrive as null and their sections are omitted.
 */
const props = defineProps<{ row: ManagedAccount; actor: HostedAccount; groups: LearnerGroup[]; collections: ManagedCollection[]; loading: boolean }>()
const emit = defineEmits<{ change: [account: ManagedAccount]; remove: [id: string]; 'busy-change': [busy: boolean] }>()
const i18n = useI18nStore()
const id = useId()
const { busy, message, run } = useRequestTask()
watch(busy, value => emit('busy-change', value), { flush: 'sync' })
const delegating = ref(false)
const linking = ref(false)
const locked = computed(() => busy.value || props.loading || delegating.value || linking.value)
const feedback = ref<'membership' | 'learner' | 'staff' | 'action'>('membership')
const error = (area: typeof feedback.value): RequestMessage | null =>
  feedback.value === area && message.value ? message.value : null
const groupToAdd = ref('')
const collectionChoice = ref('')

const isCurrent = computed(() => props.row.id === props.actor.id)
const isOwner = computed(() => props.actor.role === 'owner')
const canManageAccount = computed(() => mayManageAccount(props.actor, props.row))
/** The one-time link the actor may issue the account: a new invitation while it is invited, recovery once it is active. */
const linkPurpose = computed(() => {
  if (!canManageAccount.value) return null
  if (props.row.status === 'invited') return canManage(props.actor, 'accounts.invite') ? 'invitation' : null
  if (props.row.status === 'active') return canManage(props.actor, 'accounts.recovery.write') ? 'recovery' : null
  return null
})
const memberships = computed(() => props.groups.filter(group => props.row.groupIds?.includes(group.id)))
const canManageMembership = (groupId: string) => canManageAccount.value && hasGroupPermission(props.actor, groupId, 'groups.members.write')
const canCreateGroups = computed(() => canManage(props.actor, 'groups.create'))
const availableGroups = computed(() => props.groups.filter(group => canManageMembership(group.id) && !props.row.groupIds?.includes(group.id)))
const learnerGrants = computed(() => learnerPermissions.filter(permission => props.row.permissions?.includes(permission)))
const staffGrants = computed(() => managerPermissions.filter(permission => props.row.permissions?.includes(permission)))
/** The groups each learning grant comes from, for the learner checklist. */
const inheritedGrants = computed(() => {
  const grants: Partial<Record<LearnerPermission, string[]>> = {}
  for (const group of memberships.value) for (const permission of group.permissions ?? []) (grants[permission] ??= []).push(group.name)
  return grants
})
const inheritedPermissions = computed(() => learnerPermissions.filter(permission => inheritedGrants.value[permission]?.length))
/** Whether every membership's policy is visible, so a grant's missing prerequisite can be told. */
const grantsComplete = computed(() => props.row.groupIds !== null && memberships.value.length === props.row.groupIds.length &&
  memberships.value.every(group => group.permissions !== null))
const learnerGrantsHint = computed(() => [
  i18n.t(isOwner.value ? 'managerDirectGrantsHint' : 'managerOwnerEditsPolicy'),
  ...grantsComplete.value ? [] : [i18n.t('managerInheritedGrantsWithheld')],
].join(' '))
function learnerSources(permission: LearnerPermission, granted: boolean) {
  const groups = inheritedGrants.value[permission]
  return [
    ...granted ? [i18n.t('permissionDirectSource')] : [],
    ...groups?.length ? [i18n.t('permissionInheritedSource', { groups: i18n.formatList(groups, 'conjunction') })] : [],
  ]
}
const collectionResult = computed<TextKey | undefined>(() => {
  const collection = props.collections.find(row => row.id === collectionChoice.value)
  if (!collection) return
  if (props.row.status === 'suspended') return 'permissionCollectionAccountSuspended'
  if (props.row.status === 'invited') return 'permissionCollectionAccountInvited'
  if (collection.status !== 'published') return 'permissionCollectionUnpublished'
  if (collection.audience === 'signed_in') return 'permissionCollectionEligible'
  if (!collection.groupIds || !props.row.groupIds) return 'permissionCollectionHidden'
  return collection.groupIds.some(groupId => props.row.groupIds!.includes(groupId)) ? 'permissionCollectionEligible' : 'permissionCollectionOutside'
})

function changeMembership(groupId: string, add: boolean, done?: () => void) {
  if (!groupId || locked.value || !props.row.groupIds) return
  feedback.value = 'membership'
  return run(async signal => {
    const row = props.row
    await (add ? managerApi.enroll(groupId, row.id, signal) : managerApi.removeMember(groupId, row.id, signal))
    emit('change', { ...row, groupIds: add ? [...row.groupIds!, groupId] : row.groupIds!.filter(value => value !== groupId) })
    groupToAdd.value = ''
    done?.()
    toast.success(i18n.t('managerSaved'))
  }, 'commonSaveError')
}

function savePermissions(permissions: (LearnerPermission | ManagerPermission)[], area: 'learner' | 'staff') {
  const row = props.row
  const revision = row.accessRevision
  if (revision === null) return
  feedback.value = area
  return run(async signal => {
    const { accessRevision } = await managerApi.permissions(row.id, permissions, revision, signal)
    emit('change', { ...row, permissions, accessRevision })
    toast.success(i18n.t('managerSaved'))
  }, 'commonSaveError')
}

function deleteAccount(done: () => void) {
  const row = props.row
  feedback.value = 'action'
  return run(async signal => {
    await managerApi.deleteAccount(row.id, signal)
    done()
    emit('remove', row.id)
    toast.success(i18n.t('managerAccountDeleted'))
  }, 'commonSaveError')
}

function revokeInvitation(done: () => void) {
  const row = props.row
  feedback.value = 'action'
  return run(async signal => {
    await managerApi.revokeInvitation(row.id, signal)
    done()
    emit('remove', row.id)
    toast.success(i18n.t('managerInvitationRevoked'))
  }, 'commonSaveError')
}

function changeAccount(action: AccountAction | 'revoke_invitation' | 'delete', done: () => void) {
  if (action === 'delete') return deleteAccount(done)
  if (action === 'revoke_invitation') return revokeInvitation(done)
  const row = props.row
  const roleChange = action === 'grant_manager' || action === 'remove_manager'
  if (roleChange && row.accessRevision === null) return
  feedback.value = 'action'
  return run(async signal => {
    if (roleChange) {
      const { accessRevision } = await managerApi.accountRole(row.id, action, row.accessRevision!, signal)
      emit('change', action === 'grant_manager' ? { ...row, accessRevision, role: 'manager' } : {
        ...row, accessRevision, role: 'learner', groupDelegations: row.groupDelegations === null ? null : [],
        collectionDelegations: row.collectionDelegations === null ? null : [], permissions: row.permissions === null ? null : learnerGrants.value,
      })
    } else {
      await managerApi.accountControl(row.id, action, signal)
      if (action !== 'revoke_sessions') emit('change', { ...row, status: action === 'suspend' ? 'suspended' : 'active' })
    }
    done()
    toast.success(i18n.t('managerSaved'))
  }, 'commonSaveError')
}
</script>

<template>
  <article class="grid min-w-0 gap-4" :aria-labelledby="id + '-title'">
    <Card>
      <CardHeader class="flex flex-wrap items-start gap-3">
        <span class="flex size-10 shrink-0 items-center justify-center rounded-full bg-muted text-muted-foreground">
          <domain.account class="size-5" aria-hidden="true" />
        </span>
        <div class="grid min-w-0 flex-1 gap-1.5">
          <CardTitle :id="id + '-title'" data-access-heading tabindex="-1" class="text-lg wrap-break-word outline-none"><bdi>{{ row.name }}</bdi></CardTitle>
          <CardDescription v-if="row.email" class="break-all"><bdi>{{ row.email }}</bdi></CardDescription>
          <CardDescription class="font-mono text-xs break-all"><bdi>{{ row.id }}</bdi></CardDescription>
          <AccountBadges :role="row.role" :status="row.status" :link-expires-at="row.linkExpiresAt" :current="isCurrent" />
        </div>
      </CardHeader>
      <CardFooter v-if="canManageAccount" class="border-t">
        <AccountActions :row="row" :owner="isOwner" :busy="locked" :can-change-status="canManage(actor, 'accounts.status.write')"
          :can-revoke="canManage(actor, 'accounts.sessions.revoke')" :error="error('action')" @open="message = null" @confirm="changeAccount">
          <AccountLinkDialog v-if="linkPurpose" :row="row" :purpose="linkPurpose" :locked="locked" @change="emit('change', $event)"
            @busy-change="linking = $event; emit('busy-change', $event)" />
        </AccountActions>
      </CardFooter>
    </Card>

    <Card v-if="row.groupIds !== null">
      <CardHeader>
        <CardTitle>{{ i18n.t('managerMemberships') }}</CardTitle>
        <CardDescription>{{ i18n.t('managerMembershipsHint') }}</CardDescription>
      </CardHeader>
      <CardContent class="grid gap-4">
        <ItemGroup v-if="memberships.length" class="gap-2">
          <Item v-for="group in memberships" :key="group.id" variant="outline" size="sm">
            <ItemMedia variant="icon"><domain.group aria-hidden="true" /></ItemMedia>
            <ItemContent class="min-w-0"><ItemTitle class="wrap-break-word"><bdi>{{ group.name }}</bdi></ItemTitle></ItemContent>
            <ItemActions v-if="canManageMembership(group.id)">
              <ConfirmAction :title="i18n.t('managerRemoveFromGroup', { group: group.name })" :target="row.name"
                :description="i18n.t('managerRemoveMembershipEffect')" :confirm-label="i18n.t('managerRemoveGroupMember')" destructive
                :busy="busy" :error="error('membership') && i18n.t(error('membership')!)" @update:open="open => open && (message = null)"
                @confirm="done => changeMembership(group.id, false, done)">
                <Button variant="ghost" size="sm" type="button" :disabled="locked" :aria-label="i18n.t('managerRemoveFromGroup', { group: group.name })">
                  {{ i18n.t('managerRemoveGroupMember') }}
                </Button>
              </ConfirmAction>
            </ItemActions>
          </Item>
        </ItemGroup>
        <p v-else class="text-sm text-muted-foreground">{{ i18n.t('managerNoMemberships') }}</p>
        <p v-if="canManageAccount && row.status !== 'suspended' && !groups.length" class="text-sm text-muted-foreground">
          {{ i18n.t('managerNoGroupsToJoin') }}
          <RouterLink v-if="canCreateGroups" :to="managerLinks.group()" class="font-medium text-primary underline-offset-4 hover:underline">
            {{ i18n.t('managerCreateGroupLink') }}
          </RouterLink>
        </p>
        <form v-else-if="canManageAccount && row.status !== 'suspended' && availableGroups.length" @submit.prevent="changeMembership(groupToAdd, true)">
          <Field class="max-w-lg">
            <FieldLabel :for="id + '-group'">{{ i18n.t('managerAddMembership') }}</FieldLabel>
            <div class="flex gap-2 *:data-[slot=native-select-wrapper]:min-w-0 *:data-[slot=native-select-wrapper]:flex-1">
              <NativeSelect :id="id + '-group'" v-model="groupToAdd" :disabled="locked">
                <NativeSelectOption disabled value="">{{ i18n.t('managerSelectGroup') }}</NativeSelectOption>
                <NativeSelectOption v-for="group in availableGroups" :key="group.id" :value="group.id">{{ group.name }}</NativeSelectOption>
              </NativeSelect>
              <Button variant="outline" type="submit" :disabled="locked || !groupToAdd"><Plus aria-hidden="true" />{{ i18n.t('managerAdd') }}</Button>
            </div>
          </Field>
        </form>
        <WorkspaceNotice v-if="error('membership')" tone="error" :text="i18n.t(error('membership')!)" />
        <div v-if="collections.length" class="border-t pt-4">
          <Field class="max-w-md">
            <FieldLabel :for="id + '-collection'">{{ i18n.t('permissionCheckCollection') }}</FieldLabel>
            <NativeSelect :id="id + '-collection'" v-model="collectionChoice">
              <NativeSelectOption disabled value="">{{ i18n.t('permissionPickCollection') }}</NativeSelectOption>
              <NativeSelectOption v-for="collection in collections" :key="collection.id" :value="collection.id">{{ collection.title }}</NativeSelectOption>
            </NativeSelect>
            <FieldDescription role="status">{{ i18n.t(collectionResult ?? 'permissionCheckCollectionHint') }}</FieldDescription>
          </Field>
        </div>
      </CardContent>
    </Card>

    <Alert v-if="row.role === 'owner' && row.permissions !== null">
      <ShieldCheck aria-hidden="true" />
      <AlertTitle>{{ i18n.t('workspacePermissions') }}</AlertTitle>
      <AlertDescription>{{ i18n.t('managerOwnerAccess') }}</AlertDescription>
    </Alert>
    <template v-else-if="row.permissions !== null">
      <GrantChecklist :title="i18n.t('workspacePermissions')" :description="learnerGrantsHint" :sections="checklist(learnerPermissions)"
        :saved="learnerGrants" :inherited="inheritedPermissions" :note-missing="grantsComplete" :sources="learnerSources" :busy="locked"
        :read-only="!isOwner" :error="error('learner') && i18n.t(error('learner')!)"
        @save="permissions => savePermissions([...staffGrants, ...permissions], 'learner')" />
      <GrantChecklist v-if="row.role === 'manager'" :title="i18n.t('managerStaffPermissions')"
        :description="`${i18n.t('managerSiteGrantsHint')} ${i18n.t('permissionCollectionSiteScope')}`" :sections="staffPermissionSections"
        :presets="staffPresets" :saved="staffGrants" :busy="locked" :read-only="!isOwner" :error="error('staff') && i18n.t(error('staff')!)"
        @save="permissions => savePermissions([...permissions, ...learnerGrants], 'staff')" />
    </template>

    <AccountAiAllowance v-if="row.aiAllowance" :account-id="row.id" :allowance="row.aiAllowance" :can-edit="canManage(actor, 'ai.config.write')"
      :locked="locked" @change="aiAllowance => emit('change', { ...row, aiAllowance })" />
    <AccountQuotas v-if="row.quotas" :account-id="row.id" :quotas="row.quotas" :locked="locked" @change="quotas => emit('change', { ...row, quotas })" />
    <GroupDelegationEditor v-if="row.role === 'manager' && row.groupDelegations !== null" :account="row" :groups="groups" :locked="locked" :read-only="!isOwner"
      @change="(groupDelegations, accessRevision) => emit('change', { ...row, groupDelegations, accessRevision })"
      @busy-change="delegating = $event; emit('busy-change', $event)" />
    <CollectionDelegationEditor v-if="row.role === 'manager' && isOwner && collections.length" :account="row" :collections="collections" :locked="locked"
      @change="(collectionDelegations, accessRevision) => emit('change', { ...row, collectionDelegations, accessRevision })"
      @busy-change="delegating = $event; emit('busy-change', $event)" />
    <AccountDangerZone v-if="canManageAccount" :row="row" :busy="locked" :error="error('action')"
      :can-revoke-invitation="row.status === 'invited' && canManage(actor, 'accounts.invite')"
      :can-suspend="canManage(actor, 'accounts.status.write') && row.status === 'active'" :can-delete="isOwner && row.status !== 'invited'"
      @open="message = null" @confirm="changeAccount" />
  </article>
</template>
