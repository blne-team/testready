<script setup lang="ts">
import { computed, ref, shallowRef, useId, watch } from 'vue'
import { toast } from 'vue-sonner'
import { permissionAreas, permissions, roleable, type Assignment, type NamedResource, type PlaceAccess, type Role } from '@testready/shared'
import { useOrganization } from '@/app/organization'
import { readWhole } from '@/app/paging'
import { useRequestTask } from '@/app/useRequestTask'
import { useI18nStore } from '@/i18n/store'
import DialogContent from '@/ui/DialogContent.vue'
import LoadingState from '@/ui/LoadingState.vue'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import { Button } from '@/ui/components/button'
import { Dialog, DialogClose, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from '@/ui/components/dialog'
import { Field, FieldLabel, FieldLegend, FieldSet } from '@/ui/components/field'
import { Input } from '@/ui/components/input'
import { NativeSelect, NativeSelectOptGroup, NativeSelectOption } from '@/ui/components/native-select'
import { RadioGroup, RadioGroupItem } from '@/ui/components/radio-group'
import { Spinner } from '@/ui/components/spinner'
import { peopleApi } from './api'
import { areaWords, permissionWords, useRoleNames } from './words'

/**
 * Gives a person or a group a role: where, which, and until when. The places are those this person sees, and the roles
 * those the Worker says they may give there, so nothing offered is refused; what the chosen role allows is spelled out
 * before it is given. With `at` the place is settled, as when someone asked for it, and a learner's role is offered first.
 */
const props = defineProps<{ to: Assignment['principal']; at?: NamedResource }>()
const emit = defineEmits<{ given: [] }>()
const i18n = useI18nStore()
const id = useId()
const organization = useOrganization()
const { roleName } = useRoleNames()
const open = ref(false)
const places = useRequestTask()
const offer = useRequestTask()
const giving = useRequestTask()
const listed = shallowRef<{ label: 'navGroups' | 'exploreCourses'; places: { id: string; name: string }[] }[]>([])
const place = ref('')
const access = shallowRef<PlaceAccess>()
const chosen = ref('')
const lastDay = ref('')

watch(open, shown => {
  if (!shown) return
  chosen.value = lastDay.value = ''
  giving.message.value = null
  place.value = props.at?.id ?? organization.current!.organization.id
  if (!props.at) void places.run(async signal => {
    const [collections, groups] = await Promise.all([
      readWhole(peopleApi.collections, page => ({ rows: page.items }), signal), readWhole(peopleApi.groups, page => ({ rows: page.items }), signal),
    ])
    if (signal.aborted) return
    listed.value = [
      { label: 'exploreCourses' as const, places: collections.rows.map(({ id: key, title }) => ({ id: key, name: title })) },
      { label: 'navGroups' as const, places: groups.rows.map(({ id: key, name }) => ({ id: key, name })) },
    ].filter(entry => entry.places.length)
  }, 'requestLoadFailed')
})
watch([open, place], ([shown, id]) => {
  offer.cancel()
  access.value = undefined
  if (shown && id) void offer.run(async signal => {
    const read = await peopleApi.place(id, signal)
    if (signal.aborted) return
    access.value = read
    if (!read.roles.some(role => role.id === chosen.value)) chosen.value = props.at && read.roles.some(role => role.id === 'learner') ? 'learner' : ''
  }, 'requestLoadFailed')
})

const role = computed(() => access.value?.roles.find(entry => entry.id === chosen.value))
/** What a role is about, in a few words: the areas of the catalogue it reaches. */
const about = ({ permissions: held }: Role) => i18n.formatList(permissionAreas.flatMap(area => area !== 'space' && held.some(name => permissions[name].area === area) ? [i18n.t(areaWords[area])] : []), 'conjunction')
const allows = computed(() => roleable.filter(name => role.value?.permissions.includes(name)))
/** The courses there are, when the chosen role would open all of them. */
const widens = computed(() => allows.value.some(name => name === 'learning.view' || name === 'practice.view') ? access.value?.courses : null)
const today = new Date().toLocaleDateString('sv')

function give() {
  if (!role.value || !access.value) return
  const given = { principal: props.to, scope: access.value.place, roleId: role.value.id, expiresAt: null as number | null }
  if (lastDay.value) {
    const [year, month, day] = lastDay.value.split('-').map(Number) as [number, number, number]
    // It holds through that day, where the person giving it is.
    given.expiresAt = new Date(year, month - 1, day + 1).getTime() - 1
  }
  return giving.run(async signal => {
    await peopleApi.give(given, signal)
    if (signal.aborted) return
    open.value = false
    toast.success(i18n.t('roleWasGiven'))
    emit('given')
  }, 'giveError')
}
</script>

<template>
  <Dialog v-model:open="open">
    <DialogTrigger as-child><Button type="button" variant="outline" size="sm" class="pointer-coarse:h-11">{{ i18n.t('giveRole') }}<span v-if="at" class="sr-only">: {{ to.name }}</span></Button></DialogTrigger>
    <DialogContent class="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-xl">
      <form class="grid gap-5" novalidate @submit.prevent="give">
        <DialogHeader>
          <DialogTitle>{{ i18n.t('giveTo', { name: to.name }) }}</DialogTitle>
          <DialogDescription class="sr-only">{{ i18n.t('rolesIntro') }}</DialogDescription>
        </DialogHeader>
        <p v-if="at"><bdi class="font-medium">{{ at.name }}</bdi></p>
        <Field v-else>
          <FieldLabel :for="`${id}-place`">{{ i18n.t('giveWhere') }}</FieldLabel>
          <NativeSelect :id="`${id}-place`" v-model="place" :disabled="giving.busy.value">
            <NativeSelectOption :value="organization.current!.organization.id">{{ i18n.t('placeOrganization') }}</NativeSelectOption>
            <NativeSelectOptGroup v-for="{ label, places: entries } in listed" :key="label" :label="i18n.t(label)">
              <NativeSelectOption v-for="entry in entries" :key="entry.id" :value="entry.id">{{ entry.name }}</NativeSelectOption>
            </NativeSelectOptGroup>
          </NativeSelect>
        </Field>
        <WorkspaceNotice v-if="offer.message.value ?? places.message.value" tone="error" :text="i18n.t((offer.message.value ?? places.message.value)!)" />
        <LoadingState v-else-if="!access" />
        <WorkspaceNotice v-else-if="!access.roles.length" :text="i18n.t('giveNone')" />
        <FieldSet v-else>
          <FieldLegend variant="label">{{ i18n.t('giveChoose') }}</FieldLegend>
          <RadioGroup v-model="chosen" class="grid gap-2 sm:grid-cols-2" :disabled="giving.busy.value">
            <label v-for="entry in access.roles" :key="entry.id" class="flex cursor-pointer items-start gap-3 rounded-lg border p-3 text-sm transition-colors has-data-[state=checked]:border-primary has-data-[state=checked]:bg-secondary has-data-[state=checked]:text-secondary-foreground">
              <RadioGroupItem :value="entry.id" class="mt-0.5" />
              <span class="grid min-w-0 gap-0.5"><bdi class="font-medium wrap-anywhere">{{ roleName(entry) }}</bdi><span class="text-xs">{{ about(entry) }}</span></span>
            </label>
          </RadioGroup>
        </FieldSet>
        <div v-if="role" class="grid gap-1.5 rounded-lg bg-muted px-4 py-3 text-sm" role="status">
          <p class="font-medium">{{ i18n.t('giveAllows') }}</p>
          <ul class="list-disc ps-5"><li v-for="name in allows" :key="name">{{ i18n.t(permissionWords[name]) }}</li></ul>
          <template v-if="widens">
            <p class="font-medium">{{ i18n.t('giveOpensAll', { courses: i18n.n(widens.published - widens.given) }) }}</p>
            <p v-if="widens.given">{{ i18n.t('giveKeepsClosed', { courses: i18n.n(widens.given) }) }}</p>
          </template>
        </div>
        <Field v-if="role">
          <FieldLabel :for="`${id}-until`">{{ i18n.t('giveUntil') }}</FieldLabel>
          <Input :id="`${id}-until`" v-model="lastDay" type="date" :min="today" :disabled="giving.busy.value" class="w-fit" />
        </Field>
        <WorkspaceNotice v-if="giving.message.value" tone="error" :text="i18n.t(giving.message.value)" />
        <DialogFooter>
          <DialogClose as-child><Button type="button" variant="outline" :disabled="giving.busy.value">{{ i18n.t('commonCancel') }}</Button></DialogClose>
          <Button type="submit" :disabled="!role || giving.busy.value"><Spinner v-if="giving.busy.value" aria-hidden="true" />{{ i18n.t('giveRole') }}</Button>
        </DialogFooter>
      </form>
    </DialogContent>
  </Dialog>
</template>
