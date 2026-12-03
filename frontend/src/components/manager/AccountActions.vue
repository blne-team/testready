<script setup lang="ts">
import { computed, nextTick, ref, useId } from 'vue'
import type { AccountAction, ManagedAccount } from '@exameow/shared'
import type { MessageKey } from '@/config/copy'
import { useI18nStore } from '@/stores/i18n'
import WorkspaceNotice from '@/components/workspace/WorkspaceNotice.vue'

const props = defineProps<{ row: ManagedAccount; owner: boolean; canChangeStatus: boolean; canRevoke: boolean; busy: boolean; message: MessageKey | null }>()
const emit = defineEmits<{ confirm: [action: AccountAction, done: () => void] }>()
const i18n = useI18nStore()
const dialog = ref<HTMLDialogElement>()
const heading = ref<HTMLElement>()
let trigger: HTMLButtonElement | undefined
const pending = ref<AccountAction | null>(null)
const attempted = ref(false)
const titleId = useId()
const descriptionId = useId()
const labels: Record<AccountAction, [MessageKey, MessageKey]> = {
  suspend: ['managerSuspend', 'managerSuspendEffect'],
  reactivate: ['managerReactivate', 'managerReactivateEffect'],
  revoke_sessions: ['managerRevoke', 'managerRevokeEffect'],
  grant_manager: ['managerGrant', 'managerGrantEffect'],
  remove_manager: ['managerRemoveRole', 'managerRemoveRoleEffect'],
}
const actions = computed(() => {
  const actions: AccountAction[] = []
  if (props.owner) actions.push(props.row.role === 'manager' ? 'remove_manager' : 'grant_manager')
  if (props.canRevoke && !props.row.disabled) actions.push('revoke_sessions')
  if (props.canChangeStatus) actions.push(props.row.disabled ? 'reactivate' : 'suspend')
  return actions
})
const destructive = (action: AccountAction) => action === 'suspend' || action === 'revoke_sessions' || action === 'remove_manager'

async function ask(action: AccountAction, event: MouseEvent) {
  trigger = event.currentTarget as HTMLButtonElement
  pending.value = action
  attempted.value = false
  await nextTick()
  dialog.value?.showModal()
}

function close() {
  pending.value = null
  if (trigger?.isConnected && !trigger.disabled) trigger.focus()
  else heading.value?.focus()
}

function confirm() {
  if (!pending.value || props.busy) return
  attempted.value = true
  emit('confirm', pending.value, () => dialog.value?.close())
}
</script>

<template>
  <section v-if="actions.length" class="access-section">
    <h3 ref="heading" tabindex="-1">{{ i18n.t('managerAccountActions') }}</h3>
    <div class="workspace-actions access-spaced">
      <button v-for="action in actions" :key="action" type="button" class="btn-outlined" :disabled="busy"
        :class="{ 'access-danger-outline': action === 'suspend' }" @click="ask(action, $event)">
        {{ i18n.t(labels[action][0]) }}
      </button>
    </div>
    <WorkspaceNotice v-if="message === 'managerSaved'" class="access-spaced" :text="i18n.t(message)" />
    <dialog ref="dialog" class="access-dialog" :aria-labelledby="titleId" :aria-describedby="descriptionId"
      @cancel="busy && $event.preventDefault()" @close="close">
      <form v-if="pending" class="workspace-stack" @submit.prevent="confirm">
        <div>
          <h2 :id="titleId">{{ i18n.t(labels[pending][0]) }}</h2>
          <bdi class="access-dialog-target">{{ row.email ?? row.id }}</bdi>
          <p :id="descriptionId" class="workspace-hint">{{ i18n.t(labels[pending][1]) }}</p>
        </div>
        <WorkspaceNotice v-if="attempted && message && message !== 'managerSaved'" tone="error" :text="i18n.t(message)" />
        <div class="workspace-actions justify-end">
          <button type="button" class="btn-outlined" autofocus :disabled="busy" @click="dialog?.close()">{{ i18n.t('practiceCancel') }}</button>
          <button type="submit" class="btn-filled" :class="{ 'access-danger-filled': destructive(pending) }" :disabled="busy">
            {{ i18n.t(labels[pending][0]) }}
          </button>
        </div>
      </form>
    </dialog>
  </section>
</template>
