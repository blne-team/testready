<script setup lang="ts">
import { computed, ref, useId, watch } from 'vue'
import { toast } from 'vue-sonner'
import { groupManagementPermissions, type GroupDelegation, type GroupManagementPermission, type LearnerGroup, type ManagedAccount } from '@testready/shared'
import { useRequestTask } from '@/app/useRequestTask'
import { useI18nStore } from '@/i18n/store'
import { Field, FieldLabel } from '@/ui/components/field'
import { NativeSelect, NativeSelectOption } from '@/ui/components/native-select'
import { managerApi } from './api'
import GrantChecklist from './GrantChecklist.vue'
import { checklist, groupDelegationPresets } from './permissionLabels'

/** A manager's grants for one learner group at a time; the shared prerequisites make every group grant need viewing the group. */
const props = defineProps<{ account: ManagedAccount; groups: LearnerGroup[]; locked: boolean; readOnly?: boolean }>()
const emit = defineEmits<{ change: [delegations: GroupDelegation[], accessRevision: number]; 'busy-change': [busy: boolean] }>()
const i18n = useI18nStore()
const { busy, message, run } = useRequestTask()
watch(busy, value => emit('busy-change', value), { flush: 'sync' })
const id = useId()
const groupId = ref('')
const assigned = computed(() => new Set((props.account.groupDelegations ?? []).map(entry => entry.groupId)))
const availableGroups = computed(() => props.readOnly
  ? (props.account.groupDelegations ?? []).map(entry => ({ id: entry.groupId, name: props.groups.find(group => group.id === entry.groupId)?.name ?? entry.groupId }))
  : props.groups)
const saved = computed(() => props.account.groupDelegations?.find(entry => entry.groupId === groupId.value)?.permissions ?? [])
watch(groupId, () => { message.value = null })

function save(permissions: GroupManagementPermission[]) {
  const account = props.account
  const revision = account.accessRevision
  const target = groupId.value
  if (!target || props.locked || props.readOnly || revision === null) return
  return run(async signal => {
    const { accessRevision } = await managerApi.delegateGroup(account.id, target, permissions, revision, signal)
    const otherGroups = (account.groupDelegations ?? []).filter(entry => entry.groupId !== target)
    emit('change', permissions.length ? [...otherGroups, { groupId: target, permissions }] : otherGroups, accessRevision)
    toast.success(i18n.t('managerSaved'))
  }, 'commonSaveError')
}
</script>

<template>
  <GrantChecklist :title="i18n.t('managerGroupDelegation')" :description="i18n.t(readOnly ? 'managerGroupDelegationReadOnly' : 'managerGroupDelegationHint')"
    :sections="checklist(groupManagementPermissions)" :presets="groupDelegationPresets" :saved="saved" :target="groupId"
    :busy="busy || locked" :read-only="readOnly" :error="message && i18n.t(message)" save-label="managerSaveDelegation" @save="save">
    <template #target>
      <p v-if="readOnly && !availableGroups.length" class="text-sm text-muted-foreground">{{ i18n.t('managerNoGroupDelegations') }}</p>
      <Field v-else class="max-w-md">
        <FieldLabel :for="id + '-group'">{{ i18n.t('managerSelectGroup') }}</FieldLabel>
        <NativeSelect :id="id + '-group'" v-model="groupId" :disabled="busy || locked">
          <NativeSelectOption value="" disabled>{{ i18n.t('managerSelectGroup') }}</NativeSelectOption>
          <NativeSelectOption v-for="group in availableGroups" :key="group.id" :value="group.id">
            {{ assigned.has(group.id) ? i18n.t('managerAssignedOption', { name: group.name }) : group.name }}
          </NativeSelectOption>
        </NativeSelect>
      </Field>
    </template>
  </GrantChecklist>
</template>
