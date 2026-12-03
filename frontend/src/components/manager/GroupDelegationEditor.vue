<script setup lang="ts">
import { computed, ref, useId, watch } from 'vue'
import { groupManagementPermissions, type GroupDelegation, type GroupManagementPermission, type LearnerGroup, type ManagedAccount } from '@exameow/shared'
import { manager } from '@/api/manager'
import WorkspaceNotice from '@/components/workspace/WorkspaceNotice.vue'
import { useManagerTask } from '@/composables/useManagerTask'
import { useI18nStore } from '@/stores/i18n'
import { enrollmentPreset, groupPermissionLabels } from './permissionLabels'

const props = defineProps<{ account: ManagedAccount; groups: LearnerGroup[]; locked: boolean; readOnly?: boolean }>()
const emit = defineEmits<{ change: [delegations: GroupDelegation[], accessRevision: number]; 'busy-change': [busy: boolean]; denied: [] }>()
const i18n = useI18nStore()
const { busy, message, run } = useManagerTask(() => emit('denied'))
watch(busy, value => emit('busy-change', value), { flush: 'sync' })
const selectId = useId()
const titleId = useId()
const groupId = ref('')
const draft = ref<GroupManagementPermission[]>([])
const empty: GroupManagementPermission[] = []
const availableGroups = computed(() => props.readOnly
  ? (props.account.groupDelegations ?? []).map(entry => ({ id: entry.groupId, name: props.groups.find(group => group.id === entry.groupId)?.name ?? entry.groupId }))
  : props.groups)
const saved = computed(() => props.account.groupDelegations?.find(entry => entry.groupId === groupId.value)?.permissions ?? empty)
const dirty = computed(() => saved.value.length !== draft.value.length || draft.value.some(permission => !saved.value.includes(permission)))

watch([saved, groupId], ([permissions], [, previousGroup]) => {
  draft.value = [...permissions]
  if (groupId.value !== previousGroup) message.value = null
}, { immediate: true })

function toggle(permission: GroupManagementPermission, enabled: boolean) {
  if (!enabled && permission === 'groups.read') {
    draft.value = []
  } else {
    draft.value = enabled ? [...draft.value, permission] : draft.value.filter(current => current !== permission)
  }
}

function save() {
  if (!groupId.value || !dirty.value || props.locked || props.readOnly) return
  const account = props.account
  if (account.accessRevision === null) return
  const revision = account.accessRevision
  const id = groupId.value
  const permissions = groupManagementPermissions.filter(permission => draft.value.includes(permission))
  return run(async signal => {
    await manager(signal).delegateGroup(account.id, id, permissions, revision)
    const otherGroups = (account.groupDelegations ?? []).filter(entry => entry.groupId !== id)
    emit('change', permissions.length ? [...otherGroups, { groupId: id, permissions }] : otherGroups, revision + 1)
  }, 'managerSaved')
}
</script>

<template>
  <form class="access-section workspace-stack" :aria-labelledby="titleId" @submit.prevent="save">
    <div>
      <h3 :id="titleId">{{ i18n.t('managerGroupDelegation') }}</h3>
      <p class="workspace-hint">{{ i18n.t(readOnly ? 'managerGroupDelegationReadOnly' : 'managerGroupDelegationHint') }}</p>
    </div>
    <p v-if="readOnly && !availableGroups.length" class="workspace-hint">{{ i18n.t('managerNoGroupDelegations') }}</p>
    <div class="workspace-field">
      <label :for="selectId">{{ i18n.t('managerSelectGroup') }}</label>
      <select :id="selectId" v-model="groupId" class="input-outlined" :disabled="busy || locked || !availableGroups.length">
        <option value="" disabled>{{ i18n.t('managerSelectGroup') }}</option>
        <option v-for="group in availableGroups" :key="group.id" :value="group.id">
          {{ account.groupDelegations?.some(entry => entry.groupId === group.id)
            ? i18n.t('managerGroupAssigned', { group: group.name }) : group.name }}
        </option>
      </select>
    </div>
    <fieldset v-if="groupId" :disabled="busy || locked || readOnly">
      <legend class="sr-only">{{ i18n.t('managerGroupDelegation') }}</legend>
      <button v-if="!readOnly" type="button" class="btn-outlined mb-2"
        :disabled="enrollmentPreset.every(permission => draft.includes(permission))"
        @click="draft = [...new Set([...draft, ...enrollmentPreset])]">
        {{ i18n.t('managerPresetEnrollment') }}
      </button>
      <label v-for="permission in groupManagementPermissions" :key="permission" class="access-grant">
        <input type="checkbox" :checked="draft.includes(permission)"
          :disabled="permission !== 'groups.read' && !draft.includes('groups.read')"
          @change="toggle(permission, ($event.target as HTMLInputElement).checked)" />
        {{ i18n.t(groupPermissionLabels[permission]) }}
      </label>
    </fieldset>
    <WorkspaceNotice v-if="message" :tone="message === 'managerSaved' ? 'info' : 'error'" :text="i18n.t(message)" />
    <div v-if="groupId && !readOnly" class="workspace-actions">
      <button type="submit" class="btn-filled" :disabled="busy || locked || !dirty">{{ i18n.t('managerSaveDelegation') }}</button>
      <button v-if="dirty" type="button" class="btn-text" :disabled="busy || locked" @click="draft = [...saved]">{{ i18n.t('managerResetPermissions') }}</button>
    </div>
  </form>
</template>
