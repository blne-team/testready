<script setup lang="ts">
import { computed, ref, shallowRef, watch } from 'vue'
import { X } from '@lucide/vue'
import { agentLimits, peoplesAlone, personalRole, type AgentRole, type NamedResource, type Role } from '@testready/shared'
import AgentRoleWords from '@/app/access/AgentRoleWords.vue'
import RoleChoice from '@/app/access/RoleChoice.vue'
import { readWhole } from '@/app/requests/paging'
import { useRequestTask } from '@/app/requests/useRequestTask'
import { useI18nStore } from '@/i18n/store'
import LoadingState from '@/ui/notices/LoadingState.vue'
import WorkspaceNotice from '@/ui/notices/WorkspaceNotice.vue'
import { Button } from '@/ui/components/button'
import { Field, FieldLabel } from '@/ui/components/field'
import { NativeSelect, NativeSelectOptGroup, NativeSelectOption } from '@/ui/components/native-select'
import { RadioGroup, RadioGroupItem } from '@/ui/components/radio-group'

import { accountApi } from '../api'

/**
 * What a person lets an agent do in one organization: everything they may, or roles at places, as people are given them.
 * The places are those the person reaches, and the roles those they hold in full there, so nothing offered is refused.
 */
const props = defineProps<{ organization: string; disabled?: boolean }>()
/** The roles, null for everything, or undefined until the person has chosen. */
const roles = defineModel<AgentRole[] | null | undefined>({ required: true })
const i18n = useI18nStore()
const ways = ['all', 'chosen'] as const
const words = { all: ['agentAccessAll', 'agentAccessAllDetail'], chosen: ['agentAccessChosen', 'agentAccessChosenDetail'] } as const
const way = computed({
  get: () => roles.value === undefined ? undefined : roles.value === null ? 'all' : 'chosen',
  set: chosen => { roles.value = chosen === 'all' ? null : [] },
})

const reading = useRequestTask()
const offering = useRequestTask()
const places = shallowRef<NamedResource[]>()
const groups = computed(() => ([['exploreCourses', 'collection'], ['navGroups', 'group']] as const)
  .map(([label, kind]) => ({ label, places: places.value?.filter(place => place.kind === kind) ?? [] })).filter(group => group.places.length))
const adding = ref(false)
const at = ref('')
const place = computed(() => places.value?.find(({ id }) => id === at.value))
const offered = shallowRef<Pick<Role, 'id' | 'name' | 'permissions'>[]>()
const role = ref('')
const expiresAt = ref<number | null>(null)

function load() {
  return reading.run(async signal => {
    const read = await readWhole((cursor, abort) => accountApi.agentPlaces(props.organization, cursor, abort), page => ({ rows: page.items }), signal)
    if (!signal.aborted) places.value = read.rows
  }, 'requestLoadFailed')
}
watch(() => props.organization, () => {
  places.value = undefined
  adding.value = false
})
// The first role is asked for at once.
watch(way, chosen => { if (chosen === 'chosen' && !roles.value?.length) add() }, { immediate: true })
function add() {
  adding.value = true
  at.value = ''
  if (!places.value) void load()
}
watch(at, id => {
  offering.cancel()
  offered.value = undefined
  role.value = place.value?.kind === 'space' ? personalRole : ''
  expiresAt.value = null
  if (id && place.value?.kind !== 'space') void offering.run(async signal => {
    const read = await accountApi.agentRoles(props.organization, id, signal)
    if (!signal.aborted) offered.value = read.roles
  }, 'requestLoadFailed')
})

const keyOf = ({ scope, roleId }: AgentRole) => `${scope.id} ${roleId}`
function take(given: AgentRole) {
  roles.value = roles.value?.filter(entry => entry !== given)
}
function give() {
  if (!place.value || !role.value) return
  const given: AgentRole = { scope: place.value, roleId: role.value, roleName: offered.value?.find(({ id }) => id === role.value)?.name ?? '', expiresAt: expiresAt.value }
  roles.value = [...roles.value?.filter(entry => keyOf(entry) !== keyOf(given)) ?? [], given]
  adding.value = false
}
</script>

<template>
  <div class="grid gap-4">
    <RadioGroup v-model="way" :aria-label="i18n.t('agentAccess')" :disabled="disabled">
      <label v-for="option in ways" :key="option" class="flex cursor-pointer items-start gap-3 rounded-lg border p-3 text-sm transition-colors has-data-[state=checked]:border-primary has-data-[state=checked]:bg-secondary has-data-[state=checked]:text-secondary-foreground">
        <RadioGroupItem class="mt-0.5" :value="option" />
        <span class="grid gap-1"><span class="font-medium">{{ i18n.t(words[option][0]) }}</span><span>{{ i18n.t(words[option][1]) }}</span></span>
      </label>
    </RadioGroup>
    <template v-if="way === 'chosen'">
      <ul v-if="roles?.length" class="divide-y rounded-lg border">
        <li v-for="given in roles" :key="keyOf(given)" class="flex items-center gap-3 px-3 py-2 text-sm">
          <AgentRoleWords class="flex-1" :role="given" />
          <Button type="button" variant="ghost" size="icon-sm" class="pointer-coarse:size-11" :disabled="disabled" :aria-label="i18n.t('roleTake')" :title="i18n.t('roleTake')" @click="take(given)"><X aria-hidden="true" /></Button>
        </li>
      </ul>
      <div v-if="adding" class="grid gap-4 rounded-lg border p-4">
        <WorkspaceNotice v-if="reading.message.value" tone="error" :text="i18n.t(reading.message.value)"><Button type="button" variant="outline" size="sm" @click="load">{{ i18n.t('commonRetry') }}</Button></WorkspaceNotice>
        <LoadingState v-else-if="!places" />
        <template v-else>
          <Field>
            <FieldLabel for="agent-place">{{ i18n.t('giveWhere') }}</FieldLabel>
            <NativeSelect id="agent-place" v-model="at" :disabled="disabled">
              <NativeSelectOption value="" disabled>{{ i18n.t('agentAccessChoosePlace') }}</NativeSelectOption>
              <NativeSelectOptGroup v-for="{ label, places: entries } in groups" :key="label" :label="i18n.t(label)">
                <NativeSelectOption v-for="entry in entries" :key="entry.id" :value="entry.id">{{ entry.name }}</NativeSelectOption>
              </NativeSelectOptGroup>
              <template v-for="entry in places" :key="entry.id">
                <NativeSelectOption v-if="entry.kind === 'organization'" :value="entry.id">{{ i18n.t('placeOrganization') }}</NativeSelectOption>
                <NativeSelectOption v-else-if="entry.kind === 'space'" :value="entry.id">{{ i18n.t('agentAccessOwnSpace') }}</NativeSelectOption>
              </template>
            </NativeSelect>
          </Field>
          <p v-if="place?.kind === 'space'" class="text-sm text-muted-foreground">{{ i18n.t('agentAccessOwnSpaceDetail') }}</p>
          <template v-else-if="place">
            <WorkspaceNotice v-if="offering.message.value" tone="error" :text="i18n.t(offering.message.value)" />
            <LoadingState v-else-if="!offered" />
            <WorkspaceNotice v-else-if="!offered.length" :text="i18n.t('agentAccessNoRole')" />
            <RoleChoice v-else :key="place.id" v-model="role" v-model:expires-at="expiresAt" :roles="offered" :without="peoplesAlone" :disabled="disabled" />
          </template>
        </template>
        <div class="flex flex-wrap justify-end gap-2">
          <Button v-if="roles?.length" type="button" variant="ghost" size="sm" class="pointer-coarse:h-11" @click="adding = false">{{ i18n.t('commonCancel') }}</Button>
          <Button type="button" variant="secondary" size="sm" class="pointer-coarse:h-11" :disabled="disabled || !role" @click="give">{{ i18n.t('agentAccessAdd') }}</Button>
        </div>
      </div>
      <Button v-else-if="(roles?.length ?? 0) < agentLimits.roles" type="button" variant="outline" size="sm" class="justify-self-start pointer-coarse:h-11" :disabled="disabled" @click="add">{{ i18n.t('agentAccessAddAnother') }}</Button>
    </template>
  </div>
</template>
