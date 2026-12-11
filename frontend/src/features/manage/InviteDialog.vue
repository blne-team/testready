<script setup lang="ts">
import { computed, ref, shallowRef, useId } from 'vue'
import { UserPlus } from '@lucide/vue'
import { hasGroupPermission, peopleLimits, type HostedAccount, type Invitation, type LearnerGroup, type ManagedAccount } from '@testready/shared'
import { useRequestTask } from '@/app/useRequestTask'
import { useI18nStore } from '@/i18n/store'
import { Button } from '@/ui/components/button'
import { Checkbox } from '@/ui/components/checkbox'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from '@/ui/components/dialog'
import { Field, FieldDescription, FieldLabel, FieldLegend, FieldSet } from '@/ui/components/field'
import { Input } from '@/ui/components/input'
import { Spinner } from '@/ui/components/spinner'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import { manager } from './api'
import IssuedLink from './IssuedLink.vue'

/**
 * Invites a person: their name, an optional email for the staff's records, and the groups they join, among the groups the
 * actor may enroll people into. The new account and its one-time link come back once; the dialog shows the link to copy.
 */
const props = defineProps<{ actor: HostedAccount; groups: LearnerGroup[] }>()
const emit = defineEmits<{ invited: [account: ManagedAccount] }>()
const i18n = useI18nStore()
const id = useId()
const open = ref(false)
const name = ref('')
const email = ref('')
const groupIds = ref<string[]>([])
const invitation = shallowRef<Invitation>()
const { busy, message, run } = useRequestTask()
const enrollable = computed(() => props.groups.filter(group => hasGroupPermission(props.actor, group.id, 'groups.members.write')))
/** An invitation joins at most `peopleLimits.invitationGroups` groups; once that many are chosen, the rest are disabled. */
const atGroupLimit = computed(() => groupIds.value.length >= peopleLimits.invitationGroups)

function reset(value: boolean) {
  if (!value) return
  name.value = ''
  email.value = ''
  groupIds.value = []
  invitation.value = undefined
  message.value = null
}

function toggle(groupId: string, checked: boolean) {
  groupIds.value = checked ? [...groupIds.value, groupId] : groupIds.value.filter(value => value !== groupId)
}

function submit() {
  const input = { name: name.value.trim(), email: email.value.trim() || null, groupIds: [...groupIds.value] }
  if (!input.name || busy.value) return
  return run(async signal => {
    const result = await manager(signal).invite(input)
    if (signal.aborted) return
    invitation.value = result
    emit('invited', result.account)
  }, 'managerInviteError')
}
</script>

<template>
  <Dialog v-model:open="open" @update:open="reset">
    <DialogTrigger as-child>
      <Button type="button"><UserPlus aria-hidden="true" />{{ i18n.t('managerInvite') }}</Button>
    </DialogTrigger>
    <DialogContent class="sm:max-w-lg" @escape-key-down="busy && $event.preventDefault()">
      <div v-if="invitation" class="grid gap-6">
        <DialogHeader>
          <DialogTitle class="wrap-anywhere">{{ i18n.t('managerInvitationLinkFor', { name: invitation.account.name }) }}</DialogTitle>
          <DialogDescription>{{ i18n.t('managerInvitationReady') }}</DialogDescription>
        </DialogHeader>
        <IssuedLink :link="invitation.link" />
        <DialogFooter>
          <Button type="button" @click="open = false">{{ i18n.t('managerLinkDone') }}</Button>
        </DialogFooter>
      </div>
      <form v-else class="grid gap-6" @submit.prevent="submit">
        <DialogHeader>
          <DialogTitle>{{ i18n.t('managerInviteTitle') }}</DialogTitle>
          <DialogDescription>{{ i18n.t('managerInviteDescription') }}</DialogDescription>
        </DialogHeader>
        <Field>
          <FieldLabel :for="`${id}-name`">{{ i18n.t('managerAccountName') }}</FieldLabel>
          <Input :id="`${id}-name`" v-model="name" :maxlength="peopleLimits.accountName" required autocomplete="off" :disabled="busy" />
        </Field>
        <Field>
          <FieldLabel :for="`${id}-email`">{{ i18n.t('managerAccountEmail') }}</FieldLabel>
          <Input :id="`${id}-email`" v-model="email" type="email" :maxlength="peopleLimits.email" autocomplete="off" spellcheck="false" dir="ltr"
            :disabled="busy" :aria-describedby="`${id}-email-hint`" />
          <FieldDescription :id="`${id}-email-hint`">{{ i18n.t('managerAccountEmailHint') }}</FieldDescription>
        </Field>
        <FieldSet class="gap-3" :disabled="busy">
          <FieldLegend variant="label">{{ i18n.t('managerInviteGroups') }}</FieldLegend>
          <p v-if="!enrollable.length" class="text-sm text-muted-foreground">{{ i18n.t('managerInviteNoGroups') }}</p>
          <div v-else class="grid max-h-56 gap-3 overflow-y-auto">
            <Field v-for="group in enrollable" :key="group.id" orientation="horizontal">
              <Checkbox :id="`${id}-group-${group.id}`" :model-value="groupIds.includes(group.id)"
                :disabled="busy || atGroupLimit && !groupIds.includes(group.id)"
                @update:model-value="toggle(group.id, $event === true)" />
              <FieldLabel :for="`${id}-group-${group.id}`" class="font-normal wrap-anywhere"><bdi>{{ group.name }}</bdi></FieldLabel>
            </Field>
          </div>
          <FieldDescription v-if="atGroupLimit">{{ i18n.t('managerInviteGroupsLimit', { n: peopleLimits.invitationGroups }) }}</FieldDescription>
        </FieldSet>
        <WorkspaceNotice v-if="message" tone="error" :text="i18n.t(message)" />
        <DialogFooter>
          <Button type="submit" :disabled="busy || !name.trim()">
            <Spinner v-if="busy" aria-hidden="true" />{{ i18n.t('managerInviteSubmit') }}
          </Button>
        </DialogFooter>
      </form>
    </DialogContent>
  </Dialog>
</template>
