<script setup lang="ts" generic="P extends AccountPermission">
import { useId, watch } from 'vue'
import { isManagerPermission, permissionPrerequisites, type AccountPermission } from '@testready/shared'
import { useDraft } from '@/app/useDraft'
import type { TextKey } from '@/i18n/messages'
import { useI18nStore } from '@/i18n/store'
import { Button } from '@/ui/components/button'
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/ui/components/card'
import { Checkbox } from '@/ui/components/checkbox'
import { Field, FieldContent, FieldDescription, FieldLabel, FieldLegend, FieldSet } from '@/ui/components/field'
import DiscardChangesGuard from '@/ui/DiscardChangesGuard.vue'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import { permissionLabels, type GrantPreset } from './permissionLabels'

/**
 * The permissions granted to one target (an account, a learner group, or a manager's delegation for one group or
 * collection), as checkboxes in sections, with presets that add the grants for a common assignment. Prerequisites come
 * from the shared map: a manager permission is unavailable until its prerequisites are checked and leaves with them; a
 * learner permission may take its prerequisites from elsewhere (`inherited`, such as the account's groups), so it notes
 * what it still needs. The draft follows `saved` until edited and starts over when `target` changes.
 */
const props = withDefaults(defineProps<{
  title: string
  description?: string
  /** The checklist's sections in order; a section without a title is the whole list. */
  sections: readonly { title?: TextKey; grants: readonly P[] }[]
  saved: readonly P[]
  /** What the draft belongs to; another target discards the draft. */
  target?: string
  presets?: readonly GrantPreset<P>[]
  /** Permissions the target holds from elsewhere, which satisfy a learner permission's prerequisites. */
  inherited?: readonly P[]
  /** Whether a learner permission notes a missing prerequisite; off when the target's other grants are not all known. */
  noteMissing?: boolean
  /** Where a permission comes from, shown under it. */
  sources?: (permission: P, granted: boolean) => string[]
  readOnly?: boolean
  busy: boolean
  error?: string | null
  saveLabel?: TextKey
}>(), { noteMissing: true, saveLabel: 'workspaceSavePermissions' })
const emit = defineEmits<{ save: [permissions: P[]] }>()
defineSlots<{ target?: () => unknown }>()
const i18n = useI18nStore()
const id = useId()
const ordered = () => props.sections.flatMap(section => section.grants)
const { draft, dirty, reset } = useDraft(() => ordered().filter(permission => props.saved.includes(permission)))
watch(() => props.target, reset)

const required = (permission: P) => (permissionPrerequisites[permission] ?? []) as readonly AccountPermission[]
const holds = (permission: AccountPermission, grants: readonly AccountPermission[]) => grants.includes(permission)
/** A manager permission's prerequisites must be in the draft itself. */
const available = (permission: P, grants: readonly P[] = draft.value) =>
  !isManagerPermission(permission) || required(permission).every(grant => holds(grant, grants))

function toggle(permission: P, checked: boolean) {
  const grants = checked ? [...draft.value, permission] : draft.value.filter(grant => grant !== permission)
  draft.value = ordered().filter(grant => grants.includes(grant) && available(grant, grants))
}

function addPreset(grants: readonly P[]) {
  draft.value = ordered().filter(permission => draft.value.includes(permission) || grants.includes(permission))
}

/** The line under a permission: where it comes from, and what a learner permission still needs. */
function note(permission: P) {
  const granted = draft.value.includes(permission)
  const parts = props.sources?.(permission, granted) ?? []
  const effective = [...draft.value, ...(props.inherited ?? [])]
  const missing = required(permission).filter(grant => !holds(grant, effective))
  if (!isManagerPermission(permission) && props.noteMissing && missing.length && holds(permission, effective)) {
    parts.push(i18n.t('permissionNeedsGrant', { grant: i18n.formatList(missing.map(grant => i18n.t(permissionLabels[grant])), 'conjunction') }))
  }
  return parts.join(' · ')
}

function save() {
  if (dirty.value && !props.readOnly && !props.busy) emit('save', [...draft.value])
}
</script>

<template>
  <Card>
    <DiscardChangesGuard :dirty="dirty && !readOnly" />
    <form class="contents" :aria-labelledby="id + '-title'" @submit.prevent="save">
      <CardHeader>
        <CardTitle :id="id + '-title'">{{ title }}</CardTitle>
        <CardDescription v-if="description">{{ description }}</CardDescription>
      </CardHeader>
      <CardContent class="grid gap-5">
        <slot name="target" />
        <template v-if="target !== ''">
          <div v-if="presets?.length && !readOnly" class="flex flex-wrap items-center gap-2">
            <span class="text-sm text-muted-foreground">{{ i18n.t('managerStaffPresets') }}</span>
            <Button v-for="preset in presets" :key="preset.label" variant="outline" size="sm" type="button"
              :disabled="busy || preset.grants.every(grant => draft.includes(grant))" @click="addPreset(preset.grants)">
              {{ i18n.t(preset.label) }}
            </Button>
          </div>
          <div class="grid min-w-0 gap-6 md:grid-cols-2">
            <FieldSet v-for="(section, index) in sections" :key="section.title ?? index" class="min-w-0 gap-3"
              :class="{ 'md:col-span-2 md:grid md:grid-cols-2 md:gap-x-6 md:gap-y-4': !section.title }" :disabled="busy || readOnly">
              <FieldLegend :variant="section.title ? 'label' : undefined" :class="{ 'sr-only': !section.title }">
                {{ section.title ? i18n.t(section.title) : title }}
              </FieldLegend>
              <Field v-for="permission in section.grants" :key="permission" orientation="horizontal">
                <Checkbox :id="`${id}-${permission}`" :model-value="draft.includes(permission)"
                  :disabled="busy || readOnly || !available(permission)" @update:model-value="toggle(permission, $event === true)" />
                <FieldContent>
                  <FieldLabel :for="`${id}-${permission}`" class="font-normal">{{ i18n.t(permissionLabels[permission]) }}</FieldLabel>
                  <FieldDescription v-if="note(permission)">{{ note(permission) }}</FieldDescription>
                </FieldContent>
              </Field>
            </FieldSet>
          </div>
        </template>
        <WorkspaceNotice v-if="error" tone="error" :text="error" />
      </CardContent>
      <CardFooter v-if="!readOnly && target !== ''" class="flex flex-wrap gap-2 border-t">
        <Button type="submit" :disabled="busy || !dirty">{{ i18n.t(saveLabel) }}</Button>
        <Button v-if="dirty" variant="ghost" type="button" :disabled="busy" @click="reset">{{ i18n.t('commonDiscardChanges') }}</Button>
      </CardFooter>
    </form>
  </Card>
</template>
