<script setup lang="ts">
import { computed, ref, useId, watch } from 'vue'
import { collectionManagementPermissions, managerPermissionPrerequisites, type CollectionDelegation, type CollectionManagementPermission, type ManagedAccount, type ManagedCollection } from '@exameow/shared'
import { manager } from '@/api/manager'
import WorkspaceNotice from '@/components/workspace/WorkspaceNotice.vue'
import { useManagerTask } from '@/composables/useManagerTask'
import { useI18nStore } from '@/stores/i18n'
import { staffPermissionLabels } from './permissionLabels'

const props = defineProps<{ account: ManagedAccount; collections: ManagedCollection[]; locked: boolean }>()
const emit = defineEmits<{ change: [CollectionDelegation[], number]; 'busy-change': [boolean]; denied: [] }>()
const i18n = useI18nStore()
const selectId = useId()
const collectionId = ref('')
const selected = computed(() => props.account.collectionDelegations?.find(row => row.collectionId === collectionId.value)?.permissions)
const draft = ref<CollectionManagementPermission[]>([])
const { busy, message, run } = useManagerTask(() => emit('denied'))
watch([collectionId, selected], () => { draft.value = [...(selected.value ?? [])] }, { immediate: true })
watch(collectionId, () => { message.value = null })
watch(busy, value => emit('busy-change', value))
const dirty = computed(() => draft.value.length !== (selected.value?.length ?? 0) || draft.value.some(grant => !selected.value?.includes(grant)))

function toggle(permission: CollectionManagementPermission, event: Event) {
  const next = new Set(draft.value)
  if ((event.target as HTMLInputElement).checked) next.add(permission)
  else next.delete(permission)
  draft.value = collectionManagementPermissions.filter(grant => next.has(grant) &&
    (managerPermissionPrerequisites[grant] ?? []).every(required => collectionManagementPermissions.some(current => current === required && next.has(current))))
}

function save() {
  const account = props.account
  const id = collectionId.value
  const revision = account.accessRevision
  const permissions = [...draft.value]
  if (!id || revision === null || !dirty.value || props.locked) return
  void run(async signal => {
    await manager(signal).delegateCollection(account.id, id, permissions, revision)
    const assignments = (account.collectionDelegations ?? []).filter(item => item.collectionId !== id)
    if (permissions.length) assignments.push({ collectionId: id, permissions })
    emit('change', assignments, revision + 1)
  }, 'managerSaved')
}
</script>

<template>
  <form class="access-section workspace-stack" @submit.prevent="save">
    <h3>{{ i18n.t('permissionCollectionDelegation') }}</h3>
    <div class="workspace-field">
      <label :for="selectId">{{ i18n.t('permissionPickCollection') }}</label>
      <select :id="selectId" v-model="collectionId" class="input-outlined" :disabled="locked || busy">
        <option value="" disabled>{{ i18n.t('permissionPickCollection') }}</option>
        <option v-for="collection in collections" :key="collection.id" :value="collection.id">{{ collection.title }}</option>
      </select>
    </div>
    <fieldset v-if="collectionId" class="space-y-2" :disabled="locked || busy">
      <legend class="sr-only">{{ i18n.t('permissionCollectionDelegation') }}</legend>
      <label v-for="permission in collectionManagementPermissions" :key="permission" class="access-grant">
        <input type="checkbox" :checked="draft.includes(permission)"
          :disabled="managerPermissionPrerequisites[permission]?.some(required => !draft.some(current => current === required))"
          @change="toggle(permission, $event)" />
        {{ i18n.t(staffPermissionLabels[permission]) }}
      </label>
      <button class="btn-outlined" :disabled="!dirty" type="submit">{{ i18n.t('workspaceSavePermissions') }}</button>
    </fieldset>
    <WorkspaceNotice v-if="message" :tone="message === 'managerSaved' ? 'info' : 'error'" :text="i18n.t(message)" />
  </form>
</template>
