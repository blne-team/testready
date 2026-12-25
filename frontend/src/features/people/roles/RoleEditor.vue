<script setup lang="ts">
import { computed, onMounted, useId } from 'vue'
import { useRouter } from 'vue-router'
import { toast } from 'vue-sonner'
import { roleFits, roleLimits, rolePlaces, type Permission, type Role } from '@testready/shared'
import { useKept, useSave } from '@/app/requests/data'
import { useDraft } from '@/app/forms/useDraft'
import { useI18nStore } from '@/i18n/store'
import BackLink from '@/ui/page/BackLink.vue'
import ConfirmAction from '@/ui/controls/ConfirmAction.vue'
import DiscardChangesGuard from '@/ui/controls/DiscardChangesGuard.vue'
import WorkspaceNotice from '@/ui/notices/WorkspaceNotice.vue'
import { Button } from '@/ui/components/button'
import { Field, FieldLabel } from '@/ui/components/field'
import { Input } from '@/ui/components/input'
import { Spinner } from '@/ui/components/spinner'
import { peopleApi } from '../api'
import PermissionList from './PermissionList.vue'
import { placeWords, useRoleNames } from '@/app/access/accessWords'

/**
 * One role: what it is called and what it allows. The organization's own are its to change; one the platform builds in is
 * read here, and made into one of their own to change it.
 */
const props = defineProps<{ role?: Role; from?: Role; canManage: boolean }>()
const i18n = useI18nStore()
const router = useRouter()
const id = useId()
const { roleName } = useRoleNames()
const kept = useKept()
const editable = computed(() => props.canManage && !props.role?.builtIn)
const start = (): { name: string; permissions: Permission[] } => props.role ? { name: props.role.name, permissions: props.role.permissions }
  : props.from ? { name: i18n.t('roleCopyName', { name: roleName(props.from) }), permissions: props.from.permissions } : { name: '', permissions: [] }
const { draft, dirty, reset, commit } = useDraft(start)
const places = computed(() => rolePlaces.filter(place => roleFits(draft.value.permissions, place)))
const complete = computed(() => !!draft.value.name.trim() && !!draft.value.permissions.length)
onMounted(() => { if (!props.role) document.getElementById(`${id}-name`)?.focus() })

const saving = useSave((_nothing: void, signal) => {
  const input = { name: draft.value.name.trim(), permissions: draft.value.permissions }
  return props.role ? peopleApi.changeRole(props.role.id, { ...input, revision: props.role.revision }, signal) : peopleApi.createRole(input, signal)
}, {
  async onSaved({ id: roleId }) {
    commit(start())
    toast.success(i18n.t(props.role ? 'roleSaved' : 'roleCreated'))
    if (props.role) return
    // Its page shows it from the list, which has it once it is read again.
    await kept.renew()
    await router.replace({ name: 'roles', params: { roleId } })
  },
})
const removing = useSave((_done: () => void, signal) => peopleApi.deleteRole(props.role!.id, signal), {
  async onSaved(_gone, done) {
    done()
    toast.success(i18n.t('roleDeleted'))
    await router.replace({ name: 'roles', params: { roleId: '' } })
  },
})
const busy = computed(() => saving.busy.value || removing.busy.value)
const message = computed(() => saving.message.value ?? removing.message.value)
const { failure } = saving
</script>

<template>
  <form class="grid gap-6" novalidate @submit.prevent="saving.save()">
    <DiscardChangesGuard :dirty="editable && dirty && !!(role || draft.name || draft.permissions.length)" />
    <div class="grid gap-4">
      <BackLink class="lg:hidden" :to="{ name: 'roles', params: { roleId: '' } }" :label="i18n.t('navRoles')" />
      <Field v-if="editable">
        <FieldLabel :for="`${id}-name`">{{ i18n.t('roleName') }}</FieldLabel>
        <Input :id="`${id}-name`" v-model="draft.name" dir="auto" :maxlength="roleLimits.name" :disabled="busy" required />
      </Field>
      <div v-else class="flex flex-wrap items-center justify-between gap-3">
        <h2 class="text-xl font-semibold"><bdi>{{ role && roleName(role) }}</bdi></h2>
        <Button v-if="canManage" variant="outline" size="sm" as-child><RouterLink :to="{ name: 'roles', params: { roleId: 'new' }, query: { from: role?.id } }">{{ i18n.t('roleCopy') }}</RouterLink></Button>
      </div>
      <p class="rounded-lg bg-muted px-4 py-3 text-sm">
        {{ places.length ? i18n.t('rolePlaces', { places: i18n.formatList(places.map(place => i18n.t(placeWords[place])), 'conjunction') }) : i18n.t('roleNothing') }}
      </p>
    </div>
    <PermissionList v-model="draft.permissions" :readonly="!editable || busy" />
    <div v-if="editable" class="sticky bottom-0 grid gap-3 border-t bg-background py-4 max-md:bottom-(--phone-navigation-height)">
      <WorkspaceNotice v-if="message" tone="error" :text="i18n.t(message)">
        <Button v-if="failure?.code === 'management_conflict'" type="button" variant="outline" size="sm" @click="kept.renew()">{{ i18n.t('commonReload') }}</Button>
      </WorkspaceNotice>
      <p v-else-if="role?.given && dirty" class="text-sm text-muted-foreground" role="status">{{ i18n.t('roleChangesAll') }}</p>
      <div class="flex flex-wrap gap-2">
        <Button type="submit" :disabled="busy || !complete || (!!role && !dirty)"><Spinner v-if="busy" aria-hidden="true" />{{ i18n.t(role ? 'roleSave' : 'roleCreate') }}</Button>
        <Button v-if="role && dirty" type="button" variant="ghost" :disabled="busy" @click="reset">{{ i18n.t('commonDiscardChanges') }}</Button>
        <ConfirmAction v-if="role && !role.given" destructive :title="i18n.t('roleDelete')" :target="role.name" :description="i18n.t('roleDeleteEffect')" :confirm-label="i18n.t('roleDelete')" :busy="busy" :error="message && i18n.t(message)" @confirm="removing.save">
          <Button type="button" variant="ghost" class="ms-auto text-destructive" :disabled="busy">{{ i18n.t('roleDelete') }}</Button>
        </ConfirmAction>
      </div>
    </div>
  </form>
</template>
