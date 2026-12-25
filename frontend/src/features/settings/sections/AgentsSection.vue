<script setup lang="ts">
import { computed, useId } from 'vue'
import { permissions, roleable, type OrganizationSettings } from '@testready/shared'
import DraftForm from '@/app/forms/DraftForm.vue'
import { permissionWords, useRoleNames } from '@/app/access/accessWords'
import { useI18nStore } from '@/i18n/store'
import { Field, FieldDescription, FieldLabel } from '@/ui/components/field'
import { NativeSelect, NativeSelectOption } from '@/ui/components/native-select'
import SwitchField from '@/ui/controls/SwitchField.vue'
import { useRoles, useSection } from '../useSettings'

/**
 * Whether members may connect agents, and the most of staff's work an agent may do, as a role: an agent never does more
 * than its person, and this is less still. Only roles that hold any of staff's work say something here.
 */
const props = defineProps<{ saved: OrganizationSettings['agents'] }>()
const i18n = useI18nStore()
const id = useId()
const { roleName } = useRoleNames()
const { value: roles } = useRoles()
const section = useSection('agents', () => props.saved)
const { draft, busy } = section
const staff = roleable.filter(name => permissions[name].class === 'staff')
const limits = computed(() => roles.value?.filter(role => role.permissions.some(name => permissions[name].class === 'staff')))
const most = computed(() => roles.value?.find(role => role.id === draft.value.roleId))
const allows = computed(() => staff.filter(name => most.value?.permissions.includes(name)))
</script>

<template>
  <DraftForm :part="section" valid>
    <SwitchField v-model="draft.allowed" :label="i18n.t('settingsAgentsLet')" :hint="i18n.t('settingsAgentsLetHint')" :disabled="busy" />
    <Field v-if="draft.allowed">
      <FieldLabel :for="`${id}-most`">{{ i18n.t('settingsAgentsMost') }}</FieldLabel>
      <NativeSelect :id="`${id}-most`" :model-value="draft.roleId ?? ''" :disabled="busy || !limits" :aria-describedby="`${id}-most-hint`" @update:model-value="value => { draft.roleId = value ? String(value) : null }">
        <NativeSelectOption value="">{{ i18n.t('settingsAgentsAsPerson') }}</NativeSelectOption>
        <NativeSelectOption v-for="role in limits" :key="role.id" :value="role.id">{{ roleName(role) }}</NativeSelectOption>
      </NativeSelect>
      <FieldDescription :id="`${id}-most-hint`">{{ i18n.t('settingsAgentsMostHint') }}</FieldDescription>
      <div v-if="most" class="grid gap-1.5 rounded-lg bg-muted px-4 py-3 text-sm" role="status">
        <p class="font-medium">{{ i18n.t('giveAllows') }}</p>
        <ul class="list-disc ps-5"><li v-for="name in allows" :key="name">{{ i18n.t(permissionWords[name]) }}</li></ul>
      </div>
    </Field>
  </DraftForm>
</template>
