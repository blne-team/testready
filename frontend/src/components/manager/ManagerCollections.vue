<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { canManageContent, hasPermission, type HostedAccount, type ManagedCollection, type ManagerWorkspace } from '@exameow/shared'
import { manager, type CollectionForm } from '@/api/manager'
import { useManagerTask } from '@/composables/useManagerTask'
import { useI18nStore } from '@/stores/i18n'
import ManagerResourceEditor from './ManagerResourceEditor.vue'
import ManagerMaterialEditor from './ManagerMaterialEditor.vue'
import ManagerLessonEditor from './ManagerLessonEditor.vue'
import WorkspaceNotice from '@/components/workspace/WorkspaceNotice.vue'

const props = defineProps<{ actor: HostedAccount; workspace: ManagerWorkspace; refresh: (signal: AbortSignal) => Promise<void>; initialCollection?: string; initialResource?: string }>()
const emit = defineEmits<{ denied: [] }>()
const i18n = useI18nStore()
const { busy, message, run } = useManagerTask(() => emit('denied'))
const form = ref<CollectionForm | null>(null)
const hasPublishedSet = ref(false)
const hasPublishedMaterial = ref(false)
const hasPublishedSpace = ref<boolean>()
const lessonEditorCollection = ref('')
const lessonRefresh = ref(0)
const tabs = [
  { id: 'practice', label: 'lessonPracticeSets' },
  { id: 'materials', label: 'materialLibrary' },
  { id: 'lessons', label: 'learningTitle' },
] as const
const tab = ref<typeof tabs[number]['id']>('practice')
const current = computed(() => props.workspace.collections.find(collection => collection.id === form.value?.id))
const canCreate = computed(() => hasPermission(props.actor, 'content.write'))
const canWrite = computed(() => current.value ? canManageContent(props.actor, 'content.write', current.value.id) : canCreate.value)
const canPublish = computed(() => !!current.value && canManageContent(props.actor, 'content.publish', current.value.id))
const audienceRestricted = computed(() => form.value?.groupIds === null || current.value?.groupIds === null)
const canEditAudience = computed(() => !audienceRestricted.value && (current.value
  ? canManageContent(props.actor, 'content.audience.write', current.value.id) : canCreate.value && hasPermission(props.actor, 'content.audience.write')))
const audienceGroups = computed(() => props.workspace.groups.map(group => ({ id: group.id, name: group.name })))
const publishedAudience = computed(() => {
  const collection = current.value
  if (!collection) return ''
  if (collection.audience === 'signed_in') return i18n.t('managerEveryone')
  const ids = collection.groupIds
  if (!ids) return ''
  return audienceGroups.value.filter(group => ids.includes(group.id)).map(group => group.name).join(', ')
})
const dirty = computed(() => {
  const row = current.value
  const draft = form.value
  if (!row || !draft) return true
  return row.title !== draft.title.trim() || row.audience !== draft.audience || (draft.audience === 'groups' &&
    (row.groupIds === null || draft.groupIds === null ? row.groupIds !== draft.groupIds :
      row.groupIds.length !== draft.groupIds.length || row.groupIds.some(id => !draft.groupIds!.includes(id))))
})
const stateLabels = { draft: 'managerDraft', published: 'managerPublished', archived: 'managerArchived' } as const

function select(collection?: ManagedCollection) {
  message.value = null
  if (form.value?.id !== collection?.id) {
    hasPublishedSet.value = false
    hasPublishedMaterial.value = false
    hasPublishedSpace.value = undefined
    lessonEditorCollection.value = tab.value === 'lessons' ? collection?.id ?? '' : ''
  }
  form.value = collection ? { ...collection, groupIds: collection.groupIds === null ? null : [...collection.groupIds] }
    : { id: crypto.randomUUID(), title: '', audience: canWrite.value && hasPermission(props.actor, 'content.audience.write') ? 'groups' : 'signed_in', groupIds: [], revision: null }
}

watch(() => props.initialCollection, id => {
  const row = props.workspace.collections.find(collection => collection.id === id)
  if (row) select(row)
}, { immediate: true })

function save() {
  const collection = form.value
  if (!collection || !canWrite.value || (current.value?.groupIds === null && collection.groupIds !== null)) return
  return run(async signal => {
    await manager(signal).collection({ ...collection, groupIds: collection.audience === 'groups' ? collection.groupIds : [] })
    collection.revision = collection.revision === null ? 0 : collection.revision + 1
    await props.refresh(signal)
  }, 'managerSaved')
}

function setStatus(action: 'publish' | 'archive') {
  const collection = form.value
  const expected = collection?.revision
  if (!collection || expected == null || dirty.value || !canPublish.value) return
  return run(async signal => {
    await manager(signal).collectionStatus(collection.id, expected, action)
    collection.revision = expected + 1
    await props.refresh(signal)
  }, 'managerSaved')
}
</script>

<template>
  <div class="workspace-stack">
    <section class="workspace-stack">
      <div v-if="canCreate" class="workspace-actions">
        <button type="button" class="btn-filled" :disabled="busy" @click="select()">{{ i18n.t('managerNewCollection') }}</button>
      </div>
      <ul class="workspace-result-list">
        <li v-for="row in workspace.collections" :key="row.id">
          <button type="button" class="flex w-full items-center justify-between gap-3 rounded-md px-3 py-2 text-start" :class="row.id === form?.id ? 'bg-[rgb(var(--md-secondary-container))] text-[rgb(var(--md-on-secondary-container))]' : 'hover:bg-[rgb(var(--md-surface-container-low))]'" :disabled="busy" :aria-pressed="row.id === form?.id" @click="select(row)">
            <span class="font-medium">{{ row.title }}</span>
            <span class="text-xs">{{ i18n.t(stateLabels[row.status]) }}</span>
          </button>
        </li>
      </ul>
    </section>
    <WorkspaceNotice v-if="!form && workspace.collections.length" :text="i18n.t('workspacePickCollection')" />
    <section v-if="form" class="min-w-0 space-y-6">
      <form class="workspace-panel workspace-stack" @submit.prevent="save">
        <h2 class="workspace-panel-title">{{ current?.title ?? i18n.t('managerNewCollection') }}</h2>
        <label class="grid gap-2 text-sm">
          {{ i18n.t('managerCollectionTitle') }}
          <input v-model="form.title" class="input-outlined" required maxlength="150" :readonly="!canWrite" />
        </label>
        <label class="grid gap-2 text-sm">
          {{ i18n.t('managerAudience') }}
          <select v-model="form.audience" class="input-outlined" :disabled="!canEditAudience">
            <option value="signed_in">{{ i18n.t('managerEveryone') }}</option>
            <option value="groups">{{ i18n.t('managerGroupsOnly') }}</option>
          </select>
        </label>
        <p v-if="audienceRestricted" class="text-sm">{{ i18n.t('managerAudienceRestricted') }}</p>
        <fieldset v-else-if="form.audience === 'groups'" class="flex flex-wrap gap-3 text-sm" :disabled="!canEditAudience">
          <legend class="mb-2">{{ i18n.t('managerGroups') }}</legend>
          <p v-if="!audienceGroups.length">{{ i18n.t('managerChooseGroup') }}</p>
          <label v-for="group in audienceGroups" :key="group.id" class="flex items-center gap-2">
            <input v-model="form.groupIds" type="checkbox" :value="group.id" />{{ group.name }}
          </label>
        </fieldset>
        <div class="flex flex-wrap gap-2">
          <button v-if="canWrite" type="submit" class="btn-outlined" :disabled="busy || !form.title.trim() || (current?.groupIds === null && form.groupIds !== null) || (form.audience === 'groups' && form.groupIds !== null && !form.groupIds.length)">{{ i18n.t('managerSaveCollection') }}</button>
          <button v-if="canPublish && current?.status === 'published'" type="button" class="btn-text" :disabled="busy || dirty" @click="setStatus('archive')">{{ i18n.t('managerArchiveCollection') }}</button>
          <button v-else-if="canPublish && current" type="button" class="btn-filled" :disabled="busy || dirty || (!hasPublishedSet && !hasPublishedMaterial && !(hasPublishedSpace ?? current.hasPublishedLearning) && current.status !== 'archived')" @click="setStatus('publish')">{{ i18n.t('managerPublishCollection') }}</button>
        </div>
        <p v-if="message" class="text-sm" role="status">{{ i18n.t(message) }}</p>
      </form>
      <p v-if="current && canPublish && publishedAudience" class="workspace-hint">
        {{ i18n.t('permissionPublishingAudience', { audience: publishedAudience }) }}
      </p>
      <div v-if="current" class="flex flex-wrap gap-2 border-b border-[rgb(var(--md-outline-variant))] pb-2">
        <button v-for="item in tabs" :key="item.id" type="button" class="btn-text" :aria-pressed="tab === item.id"
          :class="{ 'bg-[rgb(var(--md-primary-container))] text-[rgb(var(--md-on-primary-container))]': tab === item.id }" @click="tab = item.id; if (item.id === 'lessons') lessonEditorCollection = current.id">
          {{ i18n.t(item.label) }}
        </button>
      </div>
      <ManagerResourceEditor v-if="current" v-show="tab === 'practice'" :key="current.id" :collection-id="current.id" :can-write="canWrite" :can-publish="canPublish"
        :initial-resource="current.id === initialCollection ? initialResource : undefined" @denied="emit('denied')" @has-published="hasPublishedSet = $event" @published="lessonRefresh++" />
      <ManagerMaterialEditor v-if="current" v-show="tab === 'materials'" :key="`materials-${current.id}`" :collection-id="current.id" :can-write="canWrite" :can-publish="canPublish"
        @denied="emit('denied')" @has-published="hasPublishedMaterial = $event" @changed="lessonRefresh++" />
      <ManagerLessonEditor v-if="current && lessonEditorCollection === current.id" v-show="tab === 'lessons'" :key="`lessons-${current.id}`" :collection-id="current.id"
        :can-write="canWrite" :can-publish="canPublish" :refresh-token="lessonRefresh"
        :can-test="canManageContent(actor, 'content.tutor.preview', current.id)"
        @denied="emit('denied')" @has-published="hasPublishedSpace = $event" />
    </section>
  </div>
</template>
