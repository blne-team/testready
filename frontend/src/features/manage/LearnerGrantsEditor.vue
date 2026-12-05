<script setup lang="ts">
import { computed, ref, useId, watch } from 'vue'
import { learnerPermissions, learningOperations, type LearnerPermission } from '@testready/shared'
import type { MessageKey } from '@/i18n/messages'
import { useI18nStore } from '@/i18n/store'
import { Button } from '@/ui/components/button'
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/ui/components/card'
import { Checkbox } from '@/ui/components/checkbox'
import { Field, FieldContent, FieldDescription, FieldLabel } from '@/ui/components/field'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import { learnerPermissionLabels } from './permissionLabels'

/**
 * Learning grants of an account (direct grants, with the groups each grant is inherited from) or of a learner group
 * (with starting presets). Each grant shows when its prerequisite grant is missing from the effective access.
 */
const props = defineProps<{
  permissions: readonly LearnerPermission[]
  /** Account mode: the groups each grant is inherited from, and whether every membership's policy is visible. */
  groupGrants?: Partial<Record<LearnerPermission, string[]>>
  grantsComplete?: boolean
  account?: boolean
  readOnly?: boolean
  busy: boolean
  error: MessageKey | null
}>()
const emit = defineEmits<{ save: [permissions: LearnerPermission[]] }>()
const i18n = useI18nStore()
const id = useId()
const draft = ref<LearnerPermission[]>([])

const presets = [
  { label: 'permissionLearningView', grants: ['learning.view'] },
  { label: 'permissionLearningBoards', grants: ['learning.view', 'learning.boards'] },
  { label: 'permissionLearningCreate', grants: ['learning.view', 'learning.create'] },
  { label: 'permissionPresetPracticeReview', grants: ['practice.view'] },
  { label: 'permissionPresetPracticeSubmit', grants: ['practice.view', 'practice.submit'] },
] as const satisfies readonly { label: MessageKey; grants: readonly LearnerPermission[] }[]

const prerequisites = new Map<LearnerPermission, LearnerPermission>()
for (const [required, permission] of Object.values(learningOperations)) if (permission) prerequisites.set(permission, required)

const dirty = computed(() => draft.value.length !== props.permissions.length || draft.value.some(permission => !props.permissions.includes(permission)))
const effective = (permission: LearnerPermission) => draft.value.includes(permission) || !!props.groupGrants?.[permission]?.length

function reset() {
  draft.value = learnerPermissions.filter(permission => props.permissions.includes(permission))
}
watch(() => props.permissions.join(), reset, { immediate: true })

function toggle(permission: LearnerPermission, checked: boolean) {
  const grants = new Set(draft.value)
  if (checked) grants.add(permission)
  else grants.delete(permission)
  draft.value = learnerPermissions.filter(grant => grants.has(grant))
}

function addPreset(grants: readonly LearnerPermission[]) {
  draft.value = learnerPermissions.filter(permission => draft.value.includes(permission) || grants.includes(permission))
}

/** Where a grant comes from and what it still needs, in one line. */
function status(permission: LearnerPermission) {
  const parts: string[] = []
  const groups = props.groupGrants?.[permission]
  if (props.account && draft.value.includes(permission)) parts.push(i18n.t('permissionDirectSource'))
  if (groups?.length) parts.push(i18n.t('permissionInheritedSource', { groups: groups.join(', ') }))
  const required = prerequisites.get(permission)
  if (required && effective(permission) && !effective(required) && (!props.account || props.grantsComplete)) {
    parts.push(i18n.t('permissionNeedsGrant', { grant: i18n.t(learnerPermissionLabels[required]) }))
  }
  return parts.join(' · ')
}

function save() {
  if (dirty.value && !props.readOnly && !props.busy) emit('save', [...draft.value])
}
</script>

<template>
  <Card>
    <form class="contents" :aria-labelledby="id + '-title'" @submit.prevent="save">
      <CardHeader>
        <CardTitle :id="id + '-title'">{{ i18n.t(account ? 'workspacePermissions' : 'groupPermissions') }}</CardTitle>
        <CardDescription>
          {{ i18n.t(readOnly ? 'managerOwnerEditsPolicy' : account ? 'managerDirectGrantsHint' : 'managerGroupScope') }}
          <template v-if="account && !grantsComplete"> {{ i18n.t('managerInheritedGrantsWithheld') }}</template>
        </CardDescription>
      </CardHeader>
      <CardContent class="grid gap-5">
        <div v-if="!account && !readOnly" class="flex flex-wrap items-center gap-2">
          <span class="text-sm text-muted-foreground">{{ i18n.t('learnerPermissionPreset') }}</span>
          <Button v-for="preset in presets" :key="preset.label" variant="outline" size="sm" type="button"
            :disabled="busy || preset.grants.every(grant => draft.includes(grant))" @click="addPreset(preset.grants)">
            {{ i18n.t(preset.label) }}
          </Button>
        </div>
        <fieldset class="grid min-w-0 gap-x-6 gap-y-4 md:grid-cols-2" :disabled="busy || readOnly">
          <legend class="sr-only">{{ i18n.t(account ? 'workspacePermissions' : 'groupPermissions') }}</legend>
          <Field v-for="permission in learnerPermissions" :key="permission" orientation="horizontal">
            <Checkbox :id="`${id}-${permission}`" :model-value="draft.includes(permission)" :disabled="busy || readOnly"
              @update:model-value="toggle(permission, $event === true)" />
            <FieldContent>
              <FieldLabel :for="`${id}-${permission}`" class="font-normal">{{ i18n.t(learnerPermissionLabels[permission]) }}</FieldLabel>
              <FieldDescription v-if="status(permission)">{{ status(permission) }}</FieldDescription>
            </FieldContent>
          </Field>
        </fieldset>
        <WorkspaceNotice v-if="error" tone="error" :text="i18n.t(error)" />
      </CardContent>
      <CardFooter v-if="!readOnly" class="flex flex-wrap gap-2 border-t">
        <Button type="submit" :disabled="busy || !dirty">{{ i18n.t('workspaceSavePermissions') }}</Button>
        <Button v-if="dirty" variant="ghost" type="button" :disabled="busy" @click="reset">{{ i18n.t('managerResetPermissions') }}</Button>
      </CardFooter>
    </form>
  </Card>
</template>
