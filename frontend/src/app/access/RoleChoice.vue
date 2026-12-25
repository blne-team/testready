<script setup lang="ts">
import { computed, useId } from 'vue'
import { permissionAreas, permissions, roleable, type Permission, type Role } from '@testready/shared'
import { areaWords, permissionWords, useRoleNames } from '@/app/access/accessWords'
import { useI18nStore } from '@/i18n/store'
import { Field, FieldLabel, FieldLegend, FieldSet } from '@/ui/components/field'
import { Input } from '@/ui/components/input'
import { RadioGroup, RadioGroupItem } from '@/ui/components/radio-group'

/**
 * Chooses one of the roles that may be given at a place, and its last day. What the chosen role allows is spelled out
 * before it is given, but for what it does not give this holder (`without`); the slot adds what else is to be known of it.
 */
const props = defineProps<{ roles: readonly Pick<Role, 'id' | 'name' | 'permissions'>[]; disabled?: boolean; without?: readonly Permission[] }>()
/** The chosen role's id, or empty. */
const chosen = defineModel<string>({ required: true })
/** When it ends, or null for no end. */
const expiresAt = defineModel<number | null>('expiresAt', { required: true })
const i18n = useI18nStore()
const id = useId()
const { roleName } = useRoleNames()

const role = computed(() => props.roles.find(entry => entry.id === chosen.value))
/** What a role is about, in a few words: the areas of the catalogue it reaches. */
const about = ({ permissions: held }: Pick<Role, 'permissions'>) => i18n.formatList(permissionAreas.flatMap(area => area !== 'space' && held.some(name => permissions[name].area === area) ? [i18n.t(areaWords[area])] : []), 'conjunction')
const allows = computed(() => roleable.filter(name => role.value?.permissions.includes(name) && !props.without?.includes(name)))

const today = new Date().toLocaleDateString('sv')
/** The last day as its field has it. It holds through that day, where the person giving it is. */
const lastDay = computed({
  get: () => expiresAt.value === null ? '' : new Date(expiresAt.value).toLocaleDateString('sv'),
  set(chosenDay) {
    const [year, month, day] = chosenDay.split('-').map(Number)
    expiresAt.value = chosenDay ? new Date(year!, month! - 1, day! + 1).getTime() - 1 : null
  },
})
</script>

<template>
  <FieldSet>
    <FieldLegend variant="label">{{ i18n.t('giveChoose') }}</FieldLegend>
    <RadioGroup v-model="chosen" class="grid gap-2 sm:grid-cols-2" :disabled="disabled">
      <label v-for="entry in roles" :key="entry.id" class="flex cursor-pointer items-start gap-3 rounded-lg border p-3 text-sm transition-colors has-data-[state=checked]:border-primary has-data-[state=checked]:bg-secondary has-data-[state=checked]:text-secondary-foreground">
        <RadioGroupItem :value="entry.id" class="mt-0.5" />
        <span class="grid min-w-0 gap-0.5"><span class="font-medium wrap-anywhere"><bdi>{{ roleName(entry) }}</bdi></span><span class="text-xs">{{ about(entry) }}</span></span>
      </label>
    </RadioGroup>
  </FieldSet>
  <div v-if="role" class="grid gap-1.5 rounded-lg bg-muted px-4 py-3 text-sm" role="status">
    <p class="font-medium">{{ i18n.t('giveAllows') }}</p>
    <ul class="list-disc ps-5"><li v-for="name in allows" :key="name">{{ i18n.t(permissionWords[name]) }}</li></ul>
    <slot />
  </div>
  <Field v-if="role">
    <FieldLabel :for="`${id}-until`">{{ i18n.t('giveUntil') }}</FieldLabel>
    <Input :id="`${id}-until`" v-model="lastDay" type="date" :min="today" :disabled="disabled" class="w-fit" />
  </Field>
</template>
