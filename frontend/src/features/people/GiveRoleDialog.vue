<script setup lang="ts">
import { computed, ref, shallowRef, useId, watch } from 'vue'
import { toast } from 'vue-sonner'
import type { Assignment, NamedResource, PlaceAccess } from '@testready/shared'
import RoleChoice from '@/app/RoleChoice.vue'
import { useOrganization } from '@/app/organization'
import { readWhole } from '@/app/paging'
import { useRequestTask } from '@/app/useRequestTask'
import { useI18nStore } from '@/i18n/store'
import DialogContent from '@/ui/DialogContent.vue'
import LoadingState from '@/ui/LoadingState.vue'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import { Button } from '@/ui/components/button'
import { Dialog, DialogClose, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from '@/ui/components/dialog'
import { Field, FieldLabel } from '@/ui/components/field'
import { NativeSelect, NativeSelectOptGroup, NativeSelectOption } from '@/ui/components/native-select'
import { Spinner } from '@/ui/components/spinner'
import { peopleApi } from './api'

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
const open = ref(false)
const places = useRequestTask()
const offer = useRequestTask()
const giving = useRequestTask()
const listed = shallowRef<{ label: 'navGroups' | 'exploreCourses'; places: { id: string; name: string }[] }[]>([])
const place = ref('')
const access = shallowRef<PlaceAccess>()
const chosen = ref('')
const expiresAt = ref<number | null>(null)

watch(open, shown => {
  if (!shown) return
  chosen.value = ''
  expiresAt.value = null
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
/** The courses there are, when the chosen role would open all of them. */
const widens = computed(() => role.value?.permissions.some(name => name === 'learning.view' || name === 'practice.view') ? access.value?.courses : null)

function give() {
  if (!role.value || !access.value) return
  const given = { principal: props.to, scope: access.value.place, roleId: role.value.id, expiresAt: expiresAt.value }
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
        <RoleChoice v-else v-model="chosen" v-model:expires-at="expiresAt" :roles="access.roles" :disabled="giving.busy.value">
          <template v-if="widens">
            <p class="font-medium">{{ i18n.t('giveOpensAll', { courses: i18n.n(widens.published - widens.given) }) }}</p>
            <p v-if="widens.given">{{ i18n.t('giveKeepsClosed', { courses: i18n.n(widens.given) }) }}</p>
          </template>
        </RoleChoice>
        <WorkspaceNotice v-if="giving.message.value" tone="error" :text="i18n.t(giving.message.value)" />
        <DialogFooter>
          <DialogClose as-child><Button type="button" variant="outline" :disabled="giving.busy.value">{{ i18n.t('commonCancel') }}</Button></DialogClose>
          <Button type="submit" :disabled="!role || giving.busy.value"><Spinner v-if="giving.busy.value" aria-hidden="true" />{{ i18n.t('giveRole') }}</Button>
        </DialogFooter>
      </form>
    </DialogContent>
  </Dialog>
</template>
