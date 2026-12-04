<script setup lang="ts">
import { computed, ref, useId, watch } from 'vue'
import { managerPermissionPrerequisites, managerPermissions, type ManagerPermission } from '@testready/shared'
import type { MessageKey } from '@/i18n/messages'
import { useI18nStore } from '@/i18n/store'
import { Button } from '@/ui/components/button'
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/ui/components/card'
import { Checkbox } from '@/ui/components/checkbox'
import { Field, FieldLabel, FieldLegend, FieldSet } from '@/ui/components/field'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import { staffPermissionLabels, staffPermissionSections, staffPresets } from './permissionLabels'

/**
 * A manager's site-wide staff grants. Presets add the grants for a common assignment to the draft; a grant whose
 * prerequisite is unchecked is unavailable and dropped from the draft.
 */
const props = defineProps<{ permissions: readonly ManagerPermission[]; readOnly?: boolean; busy: boolean; error: MessageKey | null }>()
const emit = defineEmits<{ save: [permissions: ManagerPermission[]] }>()
const i18n = useI18nStore()
const id = useId()
const draft = ref<ManagerPermission[]>([])
const dirty = computed(() => draft.value.length !== props.permissions.length || draft.value.some(permission => !props.permissions.includes(permission)))

function reset() {
  draft.value = managerPermissions.filter(permission => props.permissions.includes(permission))
}
watch(() => props.permissions.join(), reset, { immediate: true })

const prerequisitesMet = (permission: ManagerPermission, grants: readonly ManagerPermission[] = draft.value) =>
  !managerPermissionPrerequisites[permission]?.some(required => !grants.includes(required))

function toggle(permission: ManagerPermission, checked: boolean) {
  const grants = checked ? [...draft.value, permission] : draft.value.filter(value => value !== permission)
  draft.value = managerPermissions.filter(value => grants.includes(value) && prerequisitesMet(value, grants))
}

function addPreset(grants: readonly ManagerPermission[]) {
  draft.value = managerPermissions.filter(permission => draft.value.includes(permission) || grants.includes(permission))
}

function save() {
  if (dirty.value && !props.readOnly && !props.busy) emit('save', [...draft.value])
}
</script>

<template>
  <Card>
    <form class="contents" :aria-labelledby="id + '-title'" @submit.prevent="save">
      <CardHeader>
        <CardTitle :id="id + '-title'">{{ i18n.t('managerStaffPermissions') }}</CardTitle>
        <CardDescription>{{ i18n.t('managerSiteGrantsHint') }} {{ i18n.t('permissionCollectionSiteScope') }}</CardDescription>
      </CardHeader>
      <CardContent class="grid gap-5">
        <div v-if="!readOnly" class="flex flex-wrap items-center gap-2">
          <span class="text-sm text-muted-foreground">{{ i18n.t('managerStaffPresets') }}</span>
          <Button v-for="preset in staffPresets" :key="preset.label" variant="outline" size="sm" type="button"
            :disabled="busy || preset.grants.every(permission => draft.includes(permission))" @click="addPreset(preset.grants)">
            {{ i18n.t(preset.label) }}
          </Button>
        </div>
        <div class="grid min-w-0 gap-6 md:grid-cols-2">
          <FieldSet v-for="section in staffPermissionSections" :key="section.title" class="min-w-0 gap-3" :disabled="busy || readOnly">
            <FieldLegend variant="label">{{ i18n.t(section.title) }}</FieldLegend>
            <Field v-for="permission in section.grants" :key="permission" orientation="horizontal">
              <Checkbox :id="`${id}-${permission}`" :model-value="draft.includes(permission)"
                :disabled="busy || readOnly || !prerequisitesMet(permission)" @update:model-value="toggle(permission, $event === true)" />
              <FieldLabel :for="`${id}-${permission}`" class="font-normal">{{ i18n.t(staffPermissionLabels[permission]) }}</FieldLabel>
            </Field>
          </FieldSet>
        </div>
        <WorkspaceNotice v-if="error" tone="error" :text="i18n.t(error)" />
      </CardContent>
      <CardFooter v-if="!readOnly" class="flex flex-wrap gap-2 border-t">
        <Button type="submit" :disabled="busy || !dirty">{{ i18n.t('workspaceSavePermissions') }}</Button>
        <Button v-if="dirty" variant="ghost" type="button" :disabled="busy" @click="reset">{{ i18n.t('managerResetPermissions') }}</Button>
      </CardFooter>
    </form>
  </Card>
</template>
