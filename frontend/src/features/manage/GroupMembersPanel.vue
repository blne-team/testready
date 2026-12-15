<script setup lang="ts">
import { computed, ref, useId, watch } from 'vue'
import { toast } from 'vue-sonner'
import { Plus } from '@lucide/vue'
import { mayManageAccount, peopleLimits, type HostedAccount, type LearnerGroup, type ManagedGroupMember } from '@testready/shared'
import { usePagedList } from '@/app/paging'
import { useRequestTask, type RequestMessage } from '@/app/useRequestTask'
import { useI18nStore } from '@/i18n/store'
import { Button } from '@/ui/components/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/ui/components/card'
import { Field, FieldDescription, FieldError, FieldLabel } from '@/ui/components/field'
import { Input } from '@/ui/components/input'
import { Item, ItemActions, ItemContent, ItemDescription, ItemGroup, ItemMedia, ItemTitle } from '@/ui/components/item'
import LoadingState from '@/ui/LoadingState.vue'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import { managerApi } from './api'
import AccountBadges from './AccountBadges.vue'
import ConfirmAction from '@/ui/ConfirmAction.vue'
import { domainIcons as domain } from '@/ui/domainIcons'
import { Empty, EmptyHeader, EmptyMedia, EmptyTitle } from '@/ui/components/empty'

/** A group's roster (when the actor may read it) and enrollment by exact email or account ID (when they may enroll). */
const props = defineProps<{ group: LearnerGroup; actor: HostedAccount; canReadRoster: boolean; editable: boolean }>()
const i18n = useI18nStore()
const id = useId()
const task = useRequestTask()
const { busy, message, failure: requestFailure, run } = task
const account = ref('')
const readRoster = (from: string | null, signal: AbortSignal) => managerApi.members(props.group.id, from, signal)
const roster = usePagedList('members', readRoster, { task, error: 'managerLoadMembersError' })
const { cursor } = roster
const members = computed(() => roster.rows.value ?? [])
const loaded = computed(() => !!roster.rows.value)
const failure = ref<'load' | 'add' | 'remove'>('load')
/** Enrollment finds no single eligible account for the lookup as a conflict; say so in the lookup's terms. */
const errorKey = (): RequestMessage | null => {
  if (!message.value) return null
  if (failure.value === 'add' && requestFailure.value?.status === 409) return 'managerMemberNotFound'
  return message.value
}
/** Errors about the typed lookup belong beside it; other failures show below the roster. */
const lookupError = () => {
  const key = errorKey()
  return failure.value === 'add' && (key === 'managerMemberNotFound' || key === 'managerAlreadyMember' || key === 'contentFieldRequired') ? key : null
}
const removable = (member: ManagedGroupMember) => props.editable && mayManageAccount(props.actor, member)

/** Lists the roster's first page, or the page after those listed (`more`). */
function load(more = false) {
  failure.value = 'load'
  return more ? roster.more() : roster.load()
}

function addMember() {
  const value = account.value.trim()
  if (!props.editable) return
  failure.value = 'add'
  if (!value) {
    message.value = 'contentFieldRequired'
    return
  }
  return run(async signal => {
    await managerApi.enroll(props.group.id, value, signal)
    account.value = ''
    toast.success(i18n.t('managerMemberAdded'))
    if (!props.canReadRoster) return
    const page = await readRoster(null, signal)
    if (!signal.aborted) roster.show(page)
  }, 'commonSaveError')
}

function removeMember(member: ManagedGroupMember, done: () => void) {
  failure.value = 'remove'
  return run(async signal => {
    await managerApi.removeMember(props.group.id, member.id, signal)
    roster.rows.value = members.value.filter(row => row.id !== member.id)
    done()
    toast.success(i18n.t('managerSaved'))
  }, 'commonSaveError')
}

watch(() => props.canReadRoster, allowed => {
  if (allowed) void load()
  else {
    task.cancel()
    roster.rows.value = undefined
    cursor.value = null
  }
}, { immediate: true })
</script>

<template>
  <Card>
    <CardHeader>
      <CardTitle>{{ i18n.t('managerGroupMembers') }}</CardTitle>
      <CardDescription v-if="!canReadRoster">{{ i18n.t('managerRosterHidden') }}</CardDescription>
    </CardHeader>
    <CardContent class="grid gap-4">
      <template v-if="canReadRoster">
        <LoadingState v-if="busy && !loaded" :label="i18n.t('managerLoadingMembers')" />
        <Empty v-else-if="loaded && !members.length" class="border p-4">
          <EmptyHeader>
            <EmptyMedia variant="icon"><domain.accounts aria-hidden="true" /></EmptyMedia>
            <EmptyTitle class="text-sm">{{ i18n.t('managerNoGroupMembers') }}</EmptyTitle>
          </EmptyHeader>
        </Empty>
        <ItemGroup v-if="members.length" class="gap-2">
          <Item v-for="member in members" :key="member.id" variant="outline" size="sm">
            <ItemMedia variant="icon"><domain.account aria-hidden="true" /></ItemMedia>
            <ItemContent class="min-w-0">
              <ItemTitle class="w-full truncate"><bdi>{{ member.name }}</bdi></ItemTitle>
              <ItemDescription v-if="member.email" class="w-full truncate"><bdi>{{ member.email }}</bdi></ItemDescription>
              <AccountBadges :role="member.role" :current="member.id === actor.id" compact />
            </ItemContent>
            <ItemActions v-if="removable(member)">
              <ConfirmAction :title="i18n.t('managerRemoveMember', { member: member.name })" :target="group.name"
                :description="i18n.t('managerRemoveMembershipEffect')" :confirm-label="i18n.t('managerRemoveGroupMember')" destructive :busy="busy"
                :error="message && errorKey() && i18n.t(errorKey()!)" @update:open="open => open && (message = null)"
                @confirm="done => removeMember(member, done)">
                <Button variant="ghost" size="sm" type="button" :disabled="busy" :aria-label="i18n.t('managerRemoveMember', { member: member.name })">
                  {{ i18n.t('managerRemoveGroupMember') }}
                </Button>
              </ConfirmAction>
            </ItemActions>
          </Item>
        </ItemGroup>
        <Button v-if="cursor" variant="outline" type="button" class="justify-self-start" :disabled="busy" @click="load(true)">
          {{ i18n.t('savedMore') }}
        </Button>
      </template>
      <form v-if="editable" class="border-t pt-4" novalidate @submit.prevent="addMember">
        <Field class="max-w-lg" :data-invalid="!!lookupError() || undefined">
          <FieldLabel :for="id + '-member'">{{ i18n.t('managerAddMember') }}</FieldLabel>
          <div class="flex gap-2">
            <Input :id="id + '-member'" v-model="account" :maxlength="peopleLimits.accountLookup" autocomplete="off" spellcheck="false"
              :aria-invalid="!!lookupError()" :aria-describedby="lookupError() ? `${id}-member-error ${id}-member-hint` : id + '-member-hint'" :disabled="busy" />
            <Button variant="outline" type="submit" :disabled="busy"><Plus aria-hidden="true" />{{ i18n.t('managerAddMembership') }}</Button>
          </div>
          <FieldError v-if="lookupError()" :id="id + '-member-error'">{{ i18n.t(lookupError()!) }}</FieldError>
          <FieldDescription :id="id + '-member-hint'">{{ i18n.t('managerMemberLookup') }}</FieldDescription>
        </Field>
      </form>
      <WorkspaceNotice v-if="errorKey() && !lookupError()" tone="error" :text="i18n.t(errorKey()!)">
        <Button v-if="canReadRoster && !loaded" variant="outline" size="sm" type="button" :disabled="busy" @click="load()">{{ i18n.t('commonRetry') }}</Button>
      </WorkspaceNotice>
    </CardContent>
  </Card>
</template>
