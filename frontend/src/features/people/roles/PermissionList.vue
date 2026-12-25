<script setup lang="ts">
import { computed, nextTick, ref } from 'vue'
import { permissionAreas, permissions, permissionsNeeded, roleable, withPermission, type Permission, type RoleablePermission } from '@testready/shared'
import { useI18nStore } from '@/i18n/store'
import { Switch } from '@/ui/components/switch'
import { areaWords, permissionWords } from '@/app/access/accessWords'

/**
 * Every permission a role can hold, from the catalogue: by what it is about, with what it needs. Turning one on turns on
 * what it needs, and turning one off turns off what needs it; both are shown and said as they happen.
 */
defineProps<{ readonly: boolean }>()
const held = defineModel<Permission[]>({ required: true })
const i18n = useI18nStore()
const sections = permissionAreas.flatMap(area => {
  const listed = roleable.filter(name => permissions[name].area === area)
  return area === 'space' || !listed.length ? [] : [{ area, listed }]
})
const words = (names: readonly Permission[]) => i18n.formatList(names.map(name => i18n.t(permissionWords[name as RoleablePermission])), 'conjunction')
const needs = (name: Permission) => permissionsNeeded(name).filter(needed => needed !== name)

const moved = ref<ReadonlySet<Permission>>(new Set())
const said = ref('')
async function turn(name: Permission, on: boolean) {
  const before = new Set(held.value)
  held.value = withPermission(before, name, on)
  const after = new Set(held.value)
  const along = roleable.filter(other => other !== name && before.has(other) !== after.has(other))
  // Cleared first, so that a row marked twice running is marked again.
  moved.value = new Set()
  await nextTick()
  moved.value = new Set(along)
  said.value = along.length ? i18n.t(on ? 'roleAlsoOn' : 'roleAlsoOff', { permissions: words(along) }) : ''
}
const all = computed(() => new Set(held.value))
</script>

<template>
  <div class="grid gap-6">
    <fieldset v-for="{ area, listed } in sections" :key="area" class="min-w-0">
      <legend class="mb-1 text-sm font-medium text-muted-foreground">{{ i18n.t(areaWords[area]) }}</legend>
      <ul class="divide-y">
        <li v-for="name in listed" :key="name" class="-mx-2 flex items-center gap-4 px-2 py-2.5" :class="moved.has(name) && 'animate-mark'">
          <label :for="`permission-${name}`" class="grid min-w-0 flex-1 gap-0.5 text-sm">
            <span :class="readonly && !all.has(name) && 'text-muted-foreground'">{{ i18n.t(permissionWords[name]) }}</span>
            <span v-if="!readonly && needs(name).length" class="text-xs text-muted-foreground">{{ i18n.t('roleNeeds', { permissions: words(needs(name)) }) }}</span>
          </label>
          <Switch :id="`permission-${name}`" :model-value="all.has(name)" :disabled="readonly" @update:model-value="on => turn(name, on)" />
        </li>
      </ul>
    </fieldset>
    <p role="status" class="sr-only">{{ said }}</p>
  </div>
</template>
