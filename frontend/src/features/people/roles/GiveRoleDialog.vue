<script setup lang="ts">
import { computed, ref, useId, watch } from 'vue'
import { toast } from 'vue-sonner'
import { permissions, type Assignment, type NamedResource } from '@testready/shared'
import RoleChoice from '@/app/access/RoleChoice.vue'
import { preparedCourses } from '@/app/content/courses'
import { useRead, useSave, whole } from '@/app/requests/data'
import { memberGroups } from '@/app/access/groups'
import { useOrganization } from '@/app/access/organization'
import { useI18nStore } from '@/i18n/store'
import DialogContent from '@/ui/overlays/DialogContent.vue'
import LoadingState from '@/ui/notices/LoadingState.vue'
import WorkspaceNotice from '@/ui/notices/WorkspaceNotice.vue'
import { Button } from '@/ui/components/button'
import { Dialog, DialogClose, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from '@/ui/components/dialog'
import { Field, FieldLabel } from '@/ui/components/field'
import { NativeSelect, NativeSelectOptGroup, NativeSelectOption } from '@/ui/components/native-select'
import { Spinner } from '@/ui/components/spinner'
import { peopleApi } from '../api'

/**
 * Gives a person, a group or everyone (the organization) a role: where, which, and until when. The places are those this person sees, and the roles
 * those the Worker says they may give there, so nothing offered is refused; what the chosen role allows is spelled out
 * before it is given. With `at` the place is settled, as when someone asked for it, and a learner's role is offered first.
 */
const props = defineProps<{ to: Assignment['principal']; at?: NamedResource }>()
const i18n = useI18nStore()
const id = useId()
const organization = useOrganization()
const open = ref(false)
const place = ref('')
const chosen = ref('')
const expiresAt = ref<number | null>(null)
const { value: courses, message: coursesUnread } = useRead(() => open.value && !props.at ? whole(preparedCourses()) : null)
const { value: groups, message: groupsUnread } = useRead(() => open.value && !props.at ? whole(memberGroups()) : null)
const listed = computed(() => [
  { label: 'exploreCourses' as const, places: courses.value?.map(({ id: key, title }) => ({ id: key, name: title })) ?? [] },
  { label: 'navGroups' as const, places: groups.value?.map(({ id: key, name }) => ({ id: key, name })) ?? [] },
].filter(entry => entry.places.length))
const { value: access, message: accessUnread } = useRead(() => open.value && place.value ? peopleApi.place(place.value) : null)
const unread = computed(() => accessUnread.value ?? coursesUnread.value ?? groupsUnread.value)
const giving = useSave((given: Parameters<typeof peopleApi.give>[0], signal) => peopleApi.give(given, signal), {
  onSaved() {
    open.value = false
    toast.success(i18n.t('roleWasGiven'))
  },
  fallback: 'giveError',
})

watch(open, shown => {
  if (!shown) return
  chosen.value = ''
  expiresAt.value = null
  giving.clear()
  place.value = props.at?.id ?? organization.current!.organization.id
})
/** Everyone may hold learners' roles only. */
const roles = computed(() => props.to.kind === 'organization' ? access.value?.roles.filter(role => role.permissions.every(name => permissions[name].class === 'learner')) : access.value?.roles)
watch(roles, offered => {
  if (offered && !offered.some(({ id: key }) => key === chosen.value)) chosen.value = props.at && offered.some(({ id: key }) => key === 'learner') ? 'learner' : ''
})

const role = computed(() => roles.value?.find(entry => entry.id === chosen.value))
/** The courses there are, when the chosen role would open all of them. */
const widens = computed(() => role.value?.permissions.some(name => name === 'learning.view' || name === 'practice.view') ? access.value?.courses : null)

function give() {
  if (role.value && access.value) giving.save({ principal: props.to, scope: access.value.place, roleId: role.value.id, expiresAt: expiresAt.value })
}
</script>

<template>
  <Dialog v-model:open="open">
    <DialogTrigger as-child><Button type="button" variant="outline" size="sm" class="pointer-coarse:h-11">{{ i18n.t('giveRole') }}<span v-if="at" class="sr-only">: {{ to.name }}</span></Button></DialogTrigger>
    <DialogContent class="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-xl">
      <form class="grid gap-5" novalidate @submit.prevent="give">
        <DialogHeader>
          <DialogTitle>{{ to.kind === 'organization' ? i18n.t('giveEveryone') : i18n.t('giveTo', { name: to.name }) }}</DialogTitle>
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
        <WorkspaceNotice v-if="unread" tone="error" :text="i18n.t(unread)" />
        <LoadingState v-else-if="!roles" />
        <WorkspaceNotice v-else-if="!roles.length" :text="i18n.t('giveNone')" />
        <RoleChoice v-else v-model="chosen" v-model:expires-at="expiresAt" :roles="roles" :disabled="giving.busy.value">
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
