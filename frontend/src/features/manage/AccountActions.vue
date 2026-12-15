<script setup lang="ts">
import type { RequestMessage } from '@/app/useRequestTask'
import { computed } from 'vue'
import type { AccountAction, ManagedAccount } from '@testready/shared'
import type { TextKey } from '@/i18n/messages'
import { useI18nStore } from '@/i18n/store'
import { Button } from '@/ui/components/button'
import ConfirmAction from '@/ui/ConfirmAction.vue'

/**
 * Role, session and reactivation actions the actor may take on the account, each confirmed in a dialog that names its
 * effect, after the link actions the panel passes in its slot. Suspending, deleting and revoking an invitation sit apart,
 * in `AccountDangerZone`.
 */
const props = defineProps<{ row: ManagedAccount; owner: boolean; canChangeStatus: boolean; canRevoke: boolean; busy: boolean; error: RequestMessage | null }>()
const emit = defineEmits<{ confirm: [action: AccountAction, done: () => void]; open: [] }>()
const i18n = useI18nStore()
type HeaderAction = Exclude<AccountAction, 'suspend'>
const labels: Record<HeaderAction, [TextKey, TextKey]> = {
  reactivate: ['managerReactivate', 'managerReactivateEffect'],
  revoke_sessions: ['managerRevoke', 'managerRevokeEffect'],
  grant_manager: ['managerGrant', 'managerGrantEffect'],
  remove_manager: ['managerRemoveRole', 'managerRemoveRoleEffect'],
}
const actions = computed(() => {
  const actions: HeaderAction[] = []
  if (props.owner) actions.push(props.row.role === 'manager' ? 'remove_manager' : 'grant_manager')
  if (props.canRevoke && props.row.status === 'active') actions.push('revoke_sessions')
  if (props.canChangeStatus && props.row.status === 'suspended') actions.push('reactivate')
  return actions.map(action => ({ action, label: labels[action][0], effect: labels[action][1] }))
})
const destructive = (action: HeaderAction) => action === 'revoke_sessions' || action === 'remove_manager'
</script>

<template>
  <div v-if="actions.length || $slots.default" class="flex flex-wrap gap-2" role="group" :aria-label="i18n.t('managerAccountActions')">
    <slot />
    <ConfirmAction v-for="{ action, label, effect } in actions" :key="action" :title="i18n.t(label)" :description="i18n.t(effect)"
      :target="row.name" :confirm-label="i18n.t(label)" :destructive="destructive(action)" :busy="busy"
      :error="error && i18n.t(error)" @update:open="open => open && emit('open')" @confirm="done => emit('confirm', action, done)">
      <Button :variant="action === 'reactivate' ? 'default' : 'outline'" size="sm" type="button" :disabled="busy">{{ i18n.t(label) }}</Button>
    </ConfirmAction>
  </div>
</template>
