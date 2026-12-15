<script setup lang="ts">
import { computed, ref, useId, watch } from 'vue'
import { toast } from 'vue-sonner'
import {
  collectionManagementPermissions, type CollectionDelegation, type CollectionManagementPermission, type ManagedAccount, type ManagedCollection,
} from '@testready/shared'
import { useRequestTask } from '@/app/useRequestTask'
import { useI18nStore } from '@/i18n/store'
import { Field, FieldLabel } from '@/ui/components/field'
import { NativeSelect, NativeSelectOption } from '@/ui/components/native-select'
import { managerApi } from './api'
import GrantChecklist from './GrantChecklist.vue'
import { checklist } from './permissionLabels'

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
watch(collectionId, () => { message.value = null })

function save(permissions: CollectionManagementPermission[]) {
  const account = props.account
  const target = collectionId.value
  const revision = account.accessRevision
  if (!target || revision === null || props.locked) return
  return run(async signal => {
    const { accessRevision } = await managerApi.delegateCollection(account.id, target, permissions, revision, signal)
    const assignments = (account.collectionDelegations ?? []).filter(item => item.collectionId !== target)
    if (permissions.length) assignments.push({ collectionId: target, permissions })
    emit('change', assignments, accessRevision)
    toast.success(i18n.t('managerSaved'))
  }, 'commonSaveError')
}
</script>

<template>
  <GrantChecklist :title="i18n.t('permissionCollectionDelegation')" :description="i18n.t('managerCollectionDelegationHint')"
    :sections="checklist(collectionManagementPermissions)" :saved="saved" :target="collectionId" :busy="busy || locked"
    :error="message && i18n.t(message)" @save="save">
    <template #target>
      <Field class="max-w-md">
        <FieldLabel :for="id + '-collection'">{{ i18n.t('permissionPickCollection') }}</FieldLabel>
        <NativeSelect :id="id + '-collection'" v-model="collectionId" :disabled="busy || locked">
          <NativeSelectOption value="" disabled>{{ i18n.t('permissionPickCollection') }}</NativeSelectOption>
          <NativeSelectOption v-for="collection in collections" :key="collection.id" :value="collection.id">
            {{ assigned.has(collection.id) ? i18n.t('managerAssignedOption', { name: collection.title }) : collection.title }}
          </NativeSelectOption>
        </NativeSelect>
      </Field>
    </template>
  </GrantChecklist>
</template>
