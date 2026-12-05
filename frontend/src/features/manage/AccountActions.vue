<script setup lang="ts">
import { computed } from 'vue'
import type { AccountAction, ManagedAccount } from '@testready/shared'
import type { MessageKey } from '@/i18n/messages'
import { useI18nStore } from '@/i18n/store'
import { Button } from '@/ui/components/button'
import ConfirmAction from '@/ui/ConfirmAction.vue'

/**
 * Role, status and deletion actions the actor may take on the account; each is confirmed in a dialog that names its
 * effect. Only the owner deletes accounts.
 */
const props = defineProps<{ row: ManagedAccount; owner: boolean; canChangeStatus: boolean; canRevoke: boolean; busy: boolean; error: MessageKey | null }>()
const emit = defineEmits<{ confirm: [action: AccountAction | 'delete', done: () => void]; open: [] }>()
const i18n = useI18nStore()
const labels: Record<AccountAction | 'delete', [MessageKey, MessageKey]> = {
  suspend: ['managerSuspend', 'managerSuspendEffect'],
  reactivate: ['managerReactivate', 'managerReactivateEffect'],
  revoke_sessions: ['managerRevoke', 'managerRevokeEffect'],
  grant_manager: ['managerGrant', 'managerGrantEffect'],
  remove_manager: ['managerRemoveRole', 'managerRemoveRoleEffect'],
  delete: ['managerDeleteAccount', 'managerDeleteAccountEffect'],
}
const actions = computed(() => {
  const actions: (AccountAction | 'delete')[] = []
  if (props.owner) actions.push(props.row.role === 'manager' ? 'remove_manager' : 'grant_manager')
  if (props.canRevoke && !props.row.disabled) actions.push('revoke_sessions')
  if (props.canChangeStatus) actions.push(props.row.disabled ? 'reactivate' : 'suspend')
  if (props.owner) actions.push('delete')
  return actions
})
const destructive = (action: AccountAction | 'delete') => action !== 'reactivate' && action !== 'grant_manager'
const prominent = (action: AccountAction | 'delete') => action === 'suspend' || action === 'delete'
</script>

<template>
  <div v-if="actions.length" class="flex flex-wrap gap-2" role="group" :aria-label="i18n.t('managerAccountActions')">
    <ConfirmAction v-for="action in actions" :key="action" :title="i18n.t(labels[action][0])" :description="i18n.t(labels[action][1])"
      :target="row.email ?? row.id" :confirm-label="i18n.t(labels[action][0])" :destructive="destructive(action)" :busy="busy"
      :error="error && i18n.t(error)" @update:open="open => open && emit('open')" @confirm="done => emit('confirm', action, done)">
      <Button :variant="prominent(action) ? 'destructive' : 'outline'" size="sm" type="button" :disabled="busy">{{ i18n.t(labels[action][0]) }}</Button>
    </ConfirmAction>
  </div>
</template>
