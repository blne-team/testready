<script setup lang="ts">
import { computed, ref, useId, watch } from 'vue'
import { CheckIcon, MinusIcon } from '@heroicons/vue/24/outline'
import { learnerPermissions, learningOperations, managerPermissionPrerequisites, managerPermissions, type AccountPermission, type LearnerPermission, type ManagerPermission } from '@testready/shared'
import type { MessageKey } from '@/i18n/messages'
import { useI18nStore } from '@/i18n/store'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import { staffPermissionLabels, staffPermissionSections, staffPresets } from './permissionLabels'

const props = defineProps<{
  permissions: readonly AccountPermission[]
  groupGrants?: Partial<Record<LearnerPermission, string[]>>
  grantsComplete?: boolean
  account?: boolean
  management?: boolean
  readOnly?: boolean
  busy: boolean
  message: MessageKey | null
}>()
const emit = defineEmits<{ save: [permissions: AccountPermission[]] }>()
const i18n = useI18nStore()
const titleId = useId()
const draftStaff = ref<ManagerPermission[]>([])

const learningLabels = {
  'practice.view': 'permissionPracticeView',
  'practice.submit': 'permissionPracticeSubmit',
  'practice.explain': 'permissionPracticeExplain',
  'generate.run': 'permissionGenerateRun',
  'search.view': 'permissionSearchView',
  'search.explain': 'permissionSearchExplain',
  'learning.view': 'permissionLearningView',
  'learning.explain': 'permissionLearningExplain',
  'personal.use': 'permissionPersonalUse',
  'personal.explain': 'permissionPersonalExplain',
  'speech.use': 'permissionSpeechUse',
  'images.generate': 'permissionImagesGenerate',
} as const satisfies Record<LearnerPermission, MessageKey>

const presets = [
  { label: 'personalGuidedTopics', grants: ['learning.view'] },
  { label: 'personalMySpaces', grants: ['personal.use'] },
  { label: 'permissionPresetPracticeReview', grants: ['practice.view'] },
  { label: 'permissionPresetPracticeSubmit', grants: ['practice.view', 'practice.submit'] },
] as const satisfies readonly { label: MessageKey; grants: readonly LearnerPermission[] }[]

const prerequisites = new Map<LearnerPermission, LearnerPermission>()
for (const [required, permission] of Object.values(learningOperations)) if (permission) prerequisites.set(permission, required)

function addLearningPreset(grants: readonly LearnerPermission[]) {
  draftPersonal.value = [...new Set([...draftPersonal.value, ...grants])]
}

function effective(permission: LearnerPermission) {
  return draftPersonal.value.includes(permission) || !!props.groupGrants?.[permission]?.length
}

function missing(permission: LearnerPermission) {
  const required = prerequisites.get(permission)
  return required && !effective(required) ? required : undefined
}

const savedPersonal = computed(() => learnerPermissions.filter(permission => props.permissions.includes(permission)))
const savedStaff = computed(() => props.management ? managerPermissions.filter(permission => props.permissions.includes(permission)) : [])
const draftPersonal = ref<LearnerPermission[]>([])
const dirty = computed(() => {
  const saved = [...savedStaff.value, ...savedPersonal.value]
  const next = [...draftStaff.value, ...draftPersonal.value]
  return next.length !== saved.length || next.some(permission => !saved.includes(permission))
})

function reset() {
  draftStaff.value = [...savedStaff.value]
  draftPersonal.value = [...savedPersonal.value]
}

watch([() => props.permissions, () => props.management], reset, { immediate: true })

function save() {
  if (dirty.value && !props.readOnly && !props.busy) {
    emit('save', [...draftStaff.value, ...draftPersonal.value])
  }
}

function staffPrerequisitesMet(permission: ManagerPermission, grants = draftStaff.value) {
  return !managerPermissionPrerequisites[permission]?.some(required => !grants.includes(required))
}

function changeStaffGrant(permission: ManagerPermission, checked: boolean) {
  const grants = checked ? [...draftStaff.value, permission] : draftStaff.value.filter(value => value !== permission)
  draftStaff.value = managerPermissions.filter(value => grants.includes(value) && staffPrerequisitesMet(value, grants))
}

function applyPreset(permissions: readonly ManagerPermission[]) {
  const grants = new Set([...draftStaff.value, ...permissions])
  draftStaff.value = managerPermissions.filter(permission => grants.has(permission))
}
</script>

<template>
  <form class="access-section access-permissions" :aria-labelledby="titleId" @submit.prevent="save">
    <div>
      <h3 :id="titleId">{{ i18n.t(account ? 'workspacePermissions' : 'groupPermissions') }}</h3>
      <p v-if="readOnly" class="workspace-hint">{{ i18n.t('managerOwnerEditsPolicy') }}</p>
    </div>
    <p v-if="account" class="workspace-hint">{{ i18n.t('managerDirectGrantsHint') }}</p>
    <p v-if="account && !grantsComplete" class="workspace-hint">{{ i18n.t('managerInheritedGrantsWithheld') }}</p>
    <div v-if="!account && !readOnly" class="space-y-2">
      <p class="workspace-hint">{{ i18n.t('learnerPermissionPreset') }}</p>
      <div class="flex flex-wrap gap-2">
        <button v-for="preset in presets" :key="preset.label" class="btn-outlined" type="button"
          :disabled="busy || preset.grants.every(grant => draftPersonal.includes(grant))" @click="addLearningPreset(preset.grants)">
          {{ i18n.t(preset.label) }}
        </button>
      </div>
    </div>

    <ul class="space-y-2">
      <li v-for="permission in learnerPermissions" :key="permission">
        <label v-if="!readOnly" class="access-grant">
          <input v-model="draftPersonal" type="checkbox" :value="permission" :disabled="busy" />
          <span>{{ i18n.t(learningLabels[permission]) }}</span>
        </label>
        <span v-else class="access-grant" :class="{ 'access-grant--on': draftPersonal.includes(permission) }">
          <component :is="draftPersonal.includes(permission) ? CheckIcon : MinusIcon" aria-hidden="true" />
          <span>{{ i18n.t(learningLabels[permission]) }} · {{ i18n.t(draftPersonal.includes(permission) ? 'managerGrantOn' : 'managerGrantOff') }}</span>
        </span>
        <small v-if="groupGrants?.[permission]?.length" class="workspace-hint block">
          {{ i18n.t('permissionInheritedSource', { groups: groupGrants[permission]!.join(', ') }) }}
        </small>
        <small v-if="account && draftPersonal.includes(permission)" class="workspace-hint block">{{ i18n.t('permissionDirectSource') }}</small>
        <small v-if="effective(permission) && missing(permission) && (!account || grantsComplete)" class="workspace-hint block">
          {{ i18n.t('permissionNeedsGrant', { grant: i18n.t(learningLabels[missing(permission)!]) }) }}
        </small>
        <small v-else-if="account && (grantsComplete || (effective(permission) && !missing(permission)))" class="workspace-hint block">
          {{ i18n.t(effective(permission) ? 'permissionEffectiveOn' : 'permissionEffectiveOff') }}
        </small>
      </li>
    </ul>

    <fieldset v-if="management" class="access-staff" :disabled="busy">
      <legend>{{ i18n.t('managerStaffPermissions') }}</legend>
      <p class="workspace-hint">{{ i18n.t('managerSiteGrantsHint') }}</p>
      <p class="workspace-hint">{{ i18n.t('permissionCollectionSiteScope') }}</p>
      <div v-if="!readOnly" class="flex flex-wrap gap-2">
        <button v-for="preset in staffPresets" :key="preset.label" type="button" class="btn-outlined"
          :disabled="preset.grants.every(permission => draftStaff.includes(permission))" @click="applyPreset(preset.grants)">
          {{ i18n.t(preset.label) }}
        </button>
      </div>
      <details :open="readOnly || dirty">
        <summary>{{ i18n.t('managerStaffGrantDetails') }}</summary>
        <div class="access-staff-groups">
        <fieldset v-for="section in staffPermissionSections" :key="section.title">
          <legend>{{ i18n.t(section.title) }}</legend>
          <template v-for="permission in section.grants" :key="permission">
            <label v-if="!readOnly" class="access-grant">
              <input type="checkbox" :checked="draftStaff.includes(permission)" :disabled="!staffPrerequisitesMet(permission)"
                @change="changeStaffGrant(permission, ($event.target as HTMLInputElement).checked)" />
              {{ i18n.t(staffPermissionLabels[permission]) }}
            </label>
            <div v-else class="access-grant" :class="{ 'access-grant--on': draftStaff.includes(permission) }">
              <component :is="draftStaff.includes(permission) ? CheckIcon : MinusIcon" aria-hidden="true" />
              <span>{{ i18n.t(staffPermissionLabels[permission]) }}: {{ i18n.t(draftStaff.includes(permission) ? 'managerGrantOn' : 'managerGrantOff') }}</span>
            </div>
          </template>
        </fieldset>
        </div>
      </details>
    </fieldset>
    <WorkspaceNotice v-if="message && (message !== 'managerSaved' || !dirty)" :tone="message === 'managerSaved' ? 'info' : 'error'" :text="i18n.t(message)" />
    <div v-if="!readOnly" class="access-permission-footer">
      <button type="submit" class="btn-filled" :disabled="busy || !dirty">{{ i18n.t('workspaceSavePermissions') }}</button>
      <button v-if="dirty" type="button" class="btn-text" :disabled="busy" @click="reset">{{ i18n.t('managerResetPermissions') }}</button>
    </div>
  </form>
</template>
