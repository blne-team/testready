<script setup lang="ts">
import { computed, nextTick, ref, useId, watch } from 'vue'
import { onBeforeRouteLeave, onBeforeRouteUpdate } from 'vue-router'
import type { HostedAiGroupRouteInput, HostedAiSettingsView } from '@exameow/shared'
import type { MessageKey } from '@/config/copy'
import { aiAssignmentsRoute, aiSettingsRoute } from '@/config/navigation'
import { useI18nStore } from '@/stores/i18n'
import WorkspaceNotice from '@/components/workspace/WorkspaceNotice.vue'

const props = defineProps<{
  snapshot: HostedAiSettingsView
  groupId?: string
  suggestedProfile?: string
  canEdit: boolean
  busy: boolean
  message: MessageKey | null
}>()
const emit = defineEmits<{
  save: [groupId: string, input: HostedAiGroupRouteInput]
  reload: []
  clearMessage: []
}>()
const i18n = useI18nStore()
const prefix = useId()
const editorTitle = ref<HTMLElement | null>(null)
const profileId = ref('')
const priority = ref<number | ''>('')
const suggested = computed(() => props.snapshot.profiles.find(item => item.id === props.suggestedProfile))
const group = computed(() => props.snapshot.groups.find(item => item.id === props.groupId))
const profile = computed(() => props.snapshot.profiles.find(item => item.id === profileId.value))
const profileNames = computed(() => new Map(props.snapshot.profiles.map(item => [item.id, item.name])))
const groups = computed(() => [...props.snapshot.groups].sort((a, b) =>
  (a.priority ?? Infinity) - (b.priority ?? Infinity) || a.name.localeCompare(b.name, i18n.locale)))
const editable = computed(() => props.canEdit && !!group.value?.canAssign)
const conflicted = computed(() => props.message === 'managerConflict')
const validPriority = computed(() => typeof priority.value === 'number' && Number.isInteger(priority.value) &&
  priority.value >= 1 && priority.value <= 1_000_000)
const changed = computed(() => !!group.value && (profileId.value !== (group.value.profileId ?? '') ||
  (!!profileId.value && priority.value !== (group.value.priority ?? ''))))
const dirty = computed(() => changed.value && (profileId.value !== initialProfileId || priority.value !== initialPriority))
let initialProfileId = ''
let initialPriority: number | '' = ''

watch([group, suggested, editable], ([selected, suggestion, canAssign]) => {
  initialProfileId = selected?.profileId ?? (selected && canAssign ? suggestion?.id ?? '' : '')
  initialPriority = selected?.priority ?? ''
  profileId.value = initialProfileId
  priority.value = initialPriority
}, { immediate: true })
watch(() => props.groupId, async () => {
  emit('clearMessage')
  await nextTick()
  editorTitle.value?.focus()
})

function mayDiscard() {
  return !editable.value || !dirty.value || window.confirm(i18n.t('workspaceAiDiscardAssignment'))
}

onBeforeRouteLeave(mayDiscard)
onBeforeRouteUpdate((to, from) => (to.query.group === from.query.group && to.query.profile === from.query.profile) ||
  (!props.busy && mayDiscard()))

function save() {
  if (!group.value || !editable.value || props.busy || conflicted.value || !changed.value || (profileId.value && !validPriority.value)) return
  emit('save', group.value.id, {
    profileId: profileId.value || null,
    priority: profileId.value ? Number(priority.value) : null,
    revision: props.snapshot.revision,
  })
}
</script>

<template>
  <div class="ai-page-stack">
    <WorkspaceNotice v-if="!snapshot.profiles.length" :text="i18n.t('workspaceAiAssignmentNeedsProfile')">
      <RouterLink v-if="canEdit" class="btn-outlined" :to="{ ...aiSettingsRoute, query: { profile: 'new' } }">
        {{ i18n.t('workspaceAiNewProfile') }}
      </RouterLink>
    </WorkspaceNotice>
    <WorkspaceNotice v-if="!groups.length" :text="i18n.t('workspaceAiNoGroups')">
      <RouterLink class="btn-outlined" :to="{ name: 'manager', query: { section: 'groups' } }">
        {{ i18n.t('managerGroups') }}
      </RouterLink>
    </WorkspaceNotice>

    <div v-if="groups.length" class="ai-group-grid">
      <section :aria-labelledby="prefix + '-groups'">
        <div class="ai-section-heading">
          <h2 :id="prefix + '-groups'" class="workspace-panel-title">{{ i18n.t('managerGroups') }}</h2>
        </div>
        <p v-if="suggested && !group" class="workspace-hint ai-group-suggestion">{{ i18n.t('workspaceAiSelectGroupForProfile', { profile: suggested.name }) }}</p>
        <div class="ai-table-frame">
          <table class="ai-table ai-group-table" :aria-labelledby="prefix + '-groups'">
            <thead>
              <tr>
                <th scope="col">{{ i18n.t('workspaceAiGroup') }}</th>
                <th scope="col">{{ i18n.t('workspaceAiProfile') }}</th>
                <th scope="col">{{ i18n.t('workspaceAiPriority') }}</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="item in groups" :key="item.id" :class="{ 'ai-row-selected': item.id === groupId }">
                <th scope="row">
                  <RouterLink class="ai-record-link" :aria-current="item.id === groupId ? 'true' : undefined"
                    :to="{ ...aiAssignmentsRoute, query: { group: item.id, profile: suggested?.id } }">
                    {{ item.name }}
                  </RouterLink>
                </th>
                <td>{{ profileNames.get(item.profileId ?? '') ?? i18n.t('workspaceAiUsesDefault') }}</td>
                <td class="tabular-nums"><span v-if="item.priority !== null">{{ item.priority }}</span><span v-else aria-hidden="true">—</span></td>
              </tr>
            </tbody>
          </table>
        </div>
        <p :id="prefix + '-priority-help'" class="workspace-hint ai-table-note">{{ i18n.t('workspaceAiPriorityHint') }}</p>
      </section>

      <section class="ai-group-editor" :aria-labelledby="prefix + '-editor'">
        <h2 :id="prefix + '-editor'" ref="editorTitle" class="workspace-panel-title" tabindex="-1">
          {{ group?.name ?? i18n.t('workspaceAiChooseGroup') }}
        </h2>
        <p v-if="!group" class="workspace-hint">{{ i18n.t(groupId ? 'workspaceAiGroupMissing' : 'workspaceAiGroupSelectHint') }}</p>
        <form v-if="group" class="ai-editor-fields" :aria-busy="busy" @submit.prevent="save">
          <p v-if="!editable" class="workspace-hint">{{ i18n.t('workspaceAiRouteReadOnly') }}</p>
          <fieldset class="ai-editor-fields" :disabled="busy || !editable">
            <div class="workspace-field">
              <label :for="prefix + '-profile'">{{ i18n.t('workspaceAiProfile') }}</label>
              <select :id="prefix + '-profile'" v-model="profileId" class="input-outlined" @change="emit('clearMessage')"
                :aria-describedby="profile ? prefix + '-model' : undefined">
                <option value="">{{ i18n.t('workspaceAiUsesDefault') }}</option>
                <option v-for="item in snapshot.profiles" :key="item.id" :value="item.id">{{ item.name }}</option>
              </select>
              <span v-if="profile" :id="prefix + '-model'" class="workspace-hint font-normal">{{ profile.model }}</span>
            </div>
            <label v-if="profileId" class="workspace-field">
              {{ i18n.t('workspaceAiPriority') }}
              <input v-model.number="priority" type="number" class="input-outlined" required min="1" max="1000000"
                :aria-describedby="prefix + '-priority-help'"
                @input="emit('clearMessage')" />
            </label>
          </fieldset>
          <WorkspaceNotice v-if="message" :tone="message === 'workspaceAiRouteSaved' ? 'info' : 'error'" :text="i18n.t(message)">
            <button v-if="conflicted || message === 'workspaceAiSaveError'" class="btn-outlined" type="button"
              :disabled="busy" @click="emit('reload')">{{ i18n.t('workspaceAiReload') }}</button>
          </WorkspaceNotice>
          <div v-if="editable" class="workspace-actions">
            <button class="btn-filled" type="submit" :disabled="busy || conflicted || !changed || (!!profileId && !validPriority)">
              {{ i18n.t('workspaceAiSaveRoute') }}
            </button>
            <span v-if="busy" class="workspace-hint" role="status">{{ i18n.t('savedSaving') }}</span>
          </div>
        </form>
      </section>
    </div>
  </div>
</template>
