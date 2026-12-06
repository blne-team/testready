<script setup lang="ts">
import { computed, ref, useId, watch } from 'vue'
import { toast } from 'vue-sonner'
import {
  collectionManagementPermissions, managerPermissionPrerequisites, type CollectionDelegation, type CollectionManagementPermission, type ManagedAccount,
  type ManagedCollection,
} from '@testready/shared'
import { useRequestTask } from '@/app/useRequestTask'
import { useI18nStore } from '@/i18n/store'
import { Button } from '@/ui/components/button'
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/ui/components/card'
import { Checkbox } from '@/ui/components/checkbox'
import { Field, FieldLabel } from '@/ui/components/field'
import { NativeSelect, NativeSelectOption } from '@/ui/components/native-select'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import { manager } from './api'
import { staffPermissionLabels } from './permissionLabels'

/** Owner-only: a manager's content grants for one collection at a time, in addition to any site-wide grants. */
const props = defineProps<{ account: ManagedAccount; collections: ManagedCollection[]; locked: boolean }>()
const emit = defineEmits<{ change: [CollectionDelegation[], number]; 'busy-change': [boolean] }>()
const i18n = useI18nStore()
const { busy, message, run } = useRequestTask()
watch(busy, value => emit('busy-change', value), { flush: 'sync' })
const id = useId()
const collectionId = ref('')
const assigned = computed(() => new Set((props.account.collectionDelegations ?? []).map(entry => entry.collectionId)))
const saved = computed(() => props.account.collectionDelegations?.find(row => row.collectionId === collectionId.value)?.permissions ?? [])
const draft = ref<CollectionManagementPermission[]>([])
const dirty = computed(() => draft.value.length !== saved.value.length || draft.value.some(grant => !saved.value.includes(grant)))
const disabled = computed(() => busy.value || props.locked)
watch([collectionId, saved], () => { draft.value = [...saved.value] }, { immediate: true })
watch(collectionId, () => { message.value = null })

const prerequisitesMet = (permission: CollectionManagementPermission, grants: readonly CollectionManagementPermission[] = draft.value) =>
  (managerPermissionPrerequisites[permission] ?? []).every(required => grants.some(grant => grant === required))

function toggle(permission: CollectionManagementPermission, checked: boolean) {
  const grants = checked ? [...draft.value, permission] : draft.value.filter(grant => grant !== permission)
  draft.value = collectionManagementPermissions.filter(grant => grants.includes(grant) && prerequisitesMet(grant, grants))
}

function save() {
  const account = props.account
  const target = collectionId.value
  const revision = account.accessRevision
  const permissions = [...draft.value]
  if (!target || revision === null || !dirty.value || disabled.value) return
  return run(async signal => {
    const { accessRevision } = await manager(signal).delegateCollection(account.id, target, permissions, revision)
    const assignments = (account.collectionDelegations ?? []).filter(item => item.collectionId !== target)
    if (permissions.length) assignments.push({ collectionId: target, permissions })
    emit('change', assignments, accessRevision)
    toast.success(i18n.t('managerSaved'))
  }, 'managerUpdateError')
}
</script>

<template>
  <Card>
    <form class="contents" :aria-labelledby="id + '-title'" @submit.prevent="save">
      <CardHeader>
        <CardTitle :id="id + '-title'">{{ i18n.t('permissionCollectionDelegation') }}</CardTitle>
        <CardDescription>{{ i18n.t('managerCollectionDelegationHint') }}</CardDescription>
      </CardHeader>
      <CardContent class="grid gap-5">
        <Field class="max-w-md">
          <FieldLabel :for="id + '-collection'">{{ i18n.t('permissionPickCollection') }}</FieldLabel>
          <NativeSelect :id="id + '-collection'" v-model="collectionId" :disabled="disabled">
            <NativeSelectOption value="" disabled>{{ i18n.t('permissionPickCollection') }}</NativeSelectOption>
            <NativeSelectOption v-for="collection in collections" :key="collection.id" :value="collection.id">
              {{ assigned.has(collection.id) ? i18n.t('managerAssignedOption', { name: collection.title }) : collection.title }}
            </NativeSelectOption>
          </NativeSelect>
        </Field>
        <fieldset v-if="collectionId" class="grid min-w-0 gap-3" :disabled="disabled">
          <legend class="sr-only">{{ i18n.t('permissionCollectionDelegation') }}</legend>
          <Field v-for="permission in collectionManagementPermissions" :key="permission" orientation="horizontal">
            <Checkbox :id="`${id}-${permission}`" :model-value="draft.includes(permission)" :disabled="disabled || !prerequisitesMet(permission)"
              @update:model-value="toggle(permission, $event === true)" />
            <FieldLabel :for="`${id}-${permission}`" class="font-normal">{{ i18n.t(staffPermissionLabels[permission]) }}</FieldLabel>
          </Field>
        </fieldset>
        <WorkspaceNotice v-if="message" tone="error" :text="i18n.t(message)" />
      </CardContent>
      <CardFooter v-if="collectionId" class="flex flex-wrap gap-2 border-t">
        <Button type="submit" :disabled="disabled || !dirty">{{ i18n.t('workspaceSavePermissions') }}</Button>
        <Button v-if="dirty" variant="ghost" type="button" :disabled="disabled" @click="draft = [...saved]">{{ i18n.t('managerResetPermissions') }}</Button>
      </CardFooter>
    </form>
  </Card>
</template>
