<script setup lang="ts">
import { ref, shallowRef, useId, watch } from 'vue'
import { Link } from '@lucide/vue'
import { accountLinkLimits, hourMs, type AccountLink, type ManagedAccount } from '@testready/shared'
import { useRequestTask } from '@/app/useRequestTask'
import { useI18nStore } from '@/i18n/store'
import { Button } from '@/ui/components/button'
import { Checkbox } from '@/ui/components/checkbox'
import DialogContent from '@/ui/DialogContent.vue'
import { Dialog, DialogClose, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from '@/ui/components/dialog'
import { Field, FieldContent, FieldDescription, FieldLabel } from '@/ui/components/field'
import { Spinner } from '@/ui/components/spinner'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import { managerApi } from './api'
import IssuedLink from './IssuedLink.vue'

/**
 * Issues an account a new one-time link, which replaces its previous one: a fresh invitation link for an invited account,
 * or a recovery link that lets an active account add a passkey, optionally after removing the passkeys and linked identities
 * it has (which also signs it out everywhere). The dialog then shows the link once.
 */
const props = defineProps<{ row: ManagedAccount; purpose: 'invitation' | 'recovery'; locked: boolean }>()
const emit = defineEmits<{ change: [account: ManagedAccount]; 'busy-change': [busy: boolean] }>()
const i18n = useI18nStore()
const id = useId()
const open = ref(false)
const removeSignInMethods = ref(false)
const link = shallowRef<AccountLink>()
const { busy, message, run } = useRequestTask()
watch(busy, value => emit('busy-change', value), { flush: 'sync' })
const recoveryHours = accountLinkLimits.recoveryMs / hourMs

function reset(value: boolean) {
  if (!value) return
  removeSignInMethods.value = false
  link.value = undefined
  message.value = null
}

function issue() {
  const row = props.row
  return run(async signal => {
    const issued = props.purpose === 'invitation'
      ? await managerApi.invitationLink(row.id, signal)
      : await managerApi.recoveryLink(row.id, { removeSignInMethods: removeSignInMethods.value }, signal)
    if (signal.aborted) return
    link.value = issued
    emit('change', { ...row, linkExpiresAt: issued.expiresAt })
  }, 'managerLinkError')
}
</script>

<template>
  <Dialog v-model:open="open" @update:open="reset">
    <DialogTrigger as-child>
      <Button variant="outline" size="sm" type="button" :disabled="locked">
        <Link aria-hidden="true" />{{ i18n.t(purpose === 'invitation' ? 'managerNewInvitationLink' : 'managerRecoveryLink') }}
      </Button>
    </DialogTrigger>
    <DialogContent class="sm:max-w-lg" @escape-key-down="busy && $event.preventDefault()">
      <div v-if="link" class="grid gap-6">
        <DialogHeader>
          <DialogTitle class="wrap-anywhere">
            {{ i18n.t(purpose === 'invitation' ? 'managerInvitationLinkFor' : 'managerRecoveryLinkFor', { name: row.name }) }}
          </DialogTitle>
          <DialogDescription>{{ i18n.t(purpose === 'invitation' ? 'managerInvitationReady' : 'managerRecoveryReady') }}</DialogDescription>
        </DialogHeader>
        <IssuedLink :link="link" />
        <DialogFooter>
          <Button type="button" @click="open = false">{{ i18n.t('managerLinkDone') }}</Button>
        </DialogFooter>
      </div>
      <form v-else class="grid gap-6" @submit.prevent="issue">
        <DialogHeader>
          <DialogTitle>{{ i18n.t(purpose === 'invitation' ? 'managerNewInvitationLink' : 'managerRecoveryLink') }}</DialogTitle>
          <DialogDescription>
            <bdi class="block font-medium wrap-break-word text-foreground">{{ row.name }}</bdi>
            {{ purpose === 'invitation' ? i18n.t('managerNewInvitationLinkEffect') : i18n.t('managerRecoveryLinkEffect', { hours: i18n.t('managerRecoveryLinkHours', recoveryHours) }) }}
          </DialogDescription>
        </DialogHeader>
        <Field v-if="purpose === 'recovery'" orientation="horizontal">
          <Checkbox :id="`${id}-remove`" :model-value="removeSignInMethods" :disabled="busy" @update:model-value="removeSignInMethods = $event === true" />
          <FieldContent>
            <FieldLabel :for="`${id}-remove`">{{ i18n.t('managerRemoveSignInMethods') }}</FieldLabel>
            <FieldDescription>{{ i18n.t('managerRemoveSignInMethodsHint') }}</FieldDescription>
          </FieldContent>
        </Field>
        <WorkspaceNotice v-if="message" tone="error" :text="i18n.t(message)" />
        <DialogFooter>
          <DialogClose as-child>
            <Button type="button" variant="outline" :disabled="busy">{{ i18n.t('commonCancel') }}</Button>
          </DialogClose>
          <Button type="submit" :variant="removeSignInMethods ? 'destructive' : 'default'" :disabled="busy">
            <Spinner v-if="busy" aria-hidden="true" />{{ i18n.t('managerIssueLink') }}
          </Button>
        </DialogFooter>
      </form>
    </DialogContent>
  </Dialog>
</template>
