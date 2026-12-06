<script setup lang="ts">
import { computed, ref, useId, watch } from 'vue'
import { toast } from 'vue-sonner'
import { groupManagementPermissions, type GroupDelegation, type GroupManagementPermission, type LearnerGroup, type ManagedAccount } from '@testready/shared'
import { useRequestTask } from '@/app/useRequestTask'
import { useI18nStore } from '@/i18n/store'
import { Button } from '@/ui/components/button'
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/ui/components/card'
import { Checkbox } from '@/ui/components/checkbox'
import { Field, FieldLabel } from '@/ui/components/field'
import { NativeSelect, NativeSelectOption } from '@/ui/components/native-select'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import { manager } from './api'
import { enrollmentPreset, groupPermissionLabels } from './permissionLabels'

/** A manager's grants for one learner group at a time. Every group grant requires viewing the group. */
const props = defineProps<{ account: ManagedAccount; groups: LearnerGroup[]; locked: boolean; readOnly?: boolean }>()
const emit = defineEmits<{ change: [delegations: GroupDelegation[], accessRevision: number]; 'busy-change': [busy: boolean] }>()
const i18n = useI18nStore()
const { busy, message, run } = useRequestTask()
watch(busy, value => emit('busy-change', value), { flush: 'sync' })
const id = useId()
const groupId = ref('')
const draft = ref<GroupManagementPermission[]>([])
const empty: GroupManagementPermission[] = []
const assigned = computed(() => new Set((props.account.groupDelegations ?? []).map(entry => entry.groupId)))
const availableGroups = computed(() => props.readOnly
  ? (props.account.groupDelegations ?? []).map(entry => ({ id: entry.groupId, name: props.groups.find(group => group.id === entry.groupId)?.name ?? entry.groupId }))
  : props.groups)
const saved = computed(() => props.account.groupDelegations?.find(entry => entry.groupId === groupId.value)?.permissions ?? empty)
const dirty = computed(() => saved.value.length !== draft.value.length || draft.value.some(permission => !saved.value.includes(permission)))
const disabled = computed(() => busy.value || props.locked || !!props.readOnly)

watch([saved, groupId], ([permissions], [, previousGroup]) => {
  draft.value = [...permissions]
  if (groupId.value !== previousGroup) message.value = null
}, { immediate: true })

function toggle(permission: GroupManagementPermission, enabled: boolean) {
  if (!enabled && permission === 'groups.read') draft.value = []
  else draft.value = groupManagementPermissions.filter(grant => grant === permission ? enabled : draft.value.includes(grant))
}

function save() {
  const account = props.account
  const revision = account.accessRevision
  const target = groupId.value
  if (!target || !dirty.value || disabled.value || revision === null) return
  const permissions = groupManagementPermissions.filter(permission => draft.value.includes(permission))
  return run(async signal => {
    const { accessRevision } = await manager(signal).delegateGroup(account.id, target, permissions, revision)
    const otherGroups = (account.groupDelegations ?? []).filter(entry => entry.groupId !== target)
    emit('change', permissions.length ? [...otherGroups, { groupId: target, permissions }] : otherGroups, accessRevision)
    toast.success(i18n.t('managerSaved'))
  }, 'managerUpdateError')
}
</script>

<template>
  <Card>
    <form class="contents" :aria-labelledby="id + '-title'" @submit.prevent="save">
      <CardHeader>
        <CardTitle :id="id + '-title'">{{ i18n.t('managerGroupDelegation') }}</CardTitle>
        <CardDescription>{{ i18n.t(readOnly ? 'managerGroupDelegationReadOnly' : 'managerGroupDelegationHint') }}</CardDescription>
      </CardHeader>
      <CardContent class="grid gap-5">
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
        <fieldset v-if="groupId" class="grid min-w-0 gap-3" :disabled="disabled">
          <legend class="sr-only">{{ i18n.t('managerGroupDelegation') }}</legend>
          <div v-if="!readOnly">
            <Button variant="outline" size="sm" type="button" :disabled="disabled || enrollmentPreset.every(permission => draft.includes(permission))"
              @click="draft = groupManagementPermissions.filter(permission => draft.includes(permission) || enrollmentPreset.some(grant => grant === permission))">
              {{ i18n.t('managerPresetEnrollment') }}
            </Button>
          </div>
          <Field v-for="permission in groupManagementPermissions" :key="permission" orientation="horizontal">
            <Checkbox :id="`${id}-${permission}`" :model-value="draft.includes(permission)"
              :disabled="disabled || (permission !== 'groups.read' && !draft.includes('groups.read'))"
              @update:model-value="toggle(permission, $event === true)" />
            <FieldLabel :for="`${id}-${permission}`" class="font-normal">{{ i18n.t(groupPermissionLabels[permission]) }}</FieldLabel>
          </Field>
        </fieldset>
        <WorkspaceNotice v-if="message" tone="error" :text="i18n.t(message)" />
      </CardContent>
      <CardFooter v-if="groupId && !readOnly" class="flex flex-wrap gap-2 border-t">
        <Button type="submit" :disabled="disabled || !dirty">{{ i18n.t('managerSaveDelegation') }}</Button>
        <Button v-if="dirty" variant="ghost" type="button" :disabled="disabled" @click="draft = [...saved]">{{ i18n.t('managerResetPermissions') }}</Button>
      </CardFooter>
    </form>
  </Card>
</template>
