<script setup lang="ts">
import type { RequestMessage } from '@/app/useRequestTask'
import { computed, ref, useId, watch } from 'vue'
import type { ManagedAccount } from '@testready/shared'
import { useI18nStore } from '@/i18n/store'
import {
  AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/ui/components/alert-dialog'
import { Button } from '@/ui/components/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/ui/components/card'
import { Field, FieldLabel } from '@/ui/components/field'
import { Input } from '@/ui/components/input'
import { Item, ItemActions, ItemContent, ItemDescription, ItemGroup, ItemTitle } from '@/ui/components/item'
import { Spinner } from '@/ui/components/spinner'
import ConfirmAction from '@/ui/ConfirmAction.vue'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'

/**
 * The account's irreversible or disruptive actions, apart at the end of its page: revoking an invited account's
 * invitation or suspending an account, each confirmed with its effect, and (for the owner) deleting it, confirmed by typing
 * the account's email or ID.
 */
const props = defineProps<{ row: ManagedAccount; canRevokeInvitation: boolean; canSuspend: boolean; canDelete: boolean; busy: boolean; error: RequestMessage | null }>()
const emit = defineEmits<{ confirm: [action: 'revoke_invitation' | 'suspend' | 'delete', done: () => void]; open: [] }>()
const i18n = useI18nStore()
const id = useId()
const deleting = ref(false)
const typed = ref('')
/** Deleting asks for the account's email, or its ID without one, which unlike its name tells accounts apart. */
const identifier = computed(() => props.row.email ?? props.row.id)
const confirmed = computed(() => typed.value.trim().toLocaleLowerCase() === identifier.value.toLocaleLowerCase())
watch(deleting, open => {
  typed.value = ''
  if (open) emit('open')
})

function remove() {
  if (confirmed.value && !props.busy) emit('confirm', 'delete', () => { deleting.value = false })
}
</script>

<template>
  <Card v-if="canRevokeInvitation || canSuspend || canDelete" class="border-destructive/40">
    <CardHeader>
      <CardTitle class="text-destructive">{{ i18n.t('managerDangerZone') }}</CardTitle>
      <CardDescription>{{ i18n.t('managerDangerZoneHint') }}</CardDescription>
    </CardHeader>
    <CardContent>
      <ItemGroup class="gap-2">
        <Item v-if="canRevokeInvitation" variant="outline" class="flex-wrap">
          <ItemContent class="basis-56">
            <ItemTitle>{{ i18n.t('managerRevokeInvitation') }}</ItemTitle>
            <ItemDescription class="line-clamp-none">{{ i18n.t('managerRevokeInvitationEffect') }}</ItemDescription>
          </ItemContent>
          <ItemActions>
            <ConfirmAction :title="i18n.t('managerRevokeInvitation')" :description="i18n.t('managerRevokeInvitationEffect')" :target="row.name"
              :confirm-label="i18n.t('managerRevokeInvitation')" destructive :busy="busy" :error="error && i18n.t(error)"
              @update:open="open => open && emit('open')" @confirm="done => emit('confirm', 'revoke_invitation', done)">
              <Button variant="outline" size="sm" type="button" class="text-destructive hover:text-destructive" :disabled="busy">
                {{ i18n.t('managerRevokeInvitation') }}
              </Button>
            </ConfirmAction>
          </ItemActions>
        </Item>
        <Item v-if="canSuspend" variant="outline" class="flex-wrap">
          <ItemContent class="basis-56">
            <ItemTitle>{{ i18n.t('managerSuspend') }}</ItemTitle>
            <ItemDescription class="line-clamp-none">{{ i18n.t('managerSuspendEffect') }}</ItemDescription>
          </ItemContent>
          <ItemActions>
            <ConfirmAction :title="i18n.t('managerSuspend')" :description="i18n.t('managerSuspendEffect')" :target="row.name"
              :confirm-label="i18n.t('managerSuspend')" destructive :busy="busy" :error="error && i18n.t(error)"
              @update:open="open => open && emit('open')" @confirm="done => emit('confirm', 'suspend', done)">
              <Button variant="outline" size="sm" type="button" class="text-destructive hover:text-destructive" :disabled="busy">
                {{ i18n.t('managerSuspend') }}
              </Button>
            </ConfirmAction>
          </ItemActions>
        </Item>
        <Item v-if="canDelete" variant="outline" class="flex-wrap">
          <ItemContent class="basis-56">
            <ItemTitle>{{ i18n.t('managerDeleteAccount') }}</ItemTitle>
            <ItemDescription class="line-clamp-none">{{ i18n.t('managerDeleteAccountHint') }}</ItemDescription>
          </ItemContent>
          <ItemActions>
            <Button variant="outline" size="sm" type="button" class="text-destructive hover:text-destructive" :disabled="busy" @click="deleting = true">
              {{ i18n.t('managerDeleteAccount') }}
            </Button>
          </ItemActions>
        </Item>
      </ItemGroup>
    </CardContent>
    <AlertDialog v-model:open="deleting">
      <AlertDialogContent @escape-key-down="busy && $event.preventDefault()">
        <form class="grid gap-4" @submit.prevent="remove">
          <AlertDialogHeader>
            <AlertDialogTitle>{{ i18n.t('managerDeleteAccount') }}</AlertDialogTitle>
            <AlertDialogDescription>
              <bdi class="block font-medium wrap-break-word text-foreground">{{ row.name }}</bdi>
              <bdi class="block wrap-break-word text-foreground">{{ identifier }}</bdi>
              {{ i18n.t('managerDeleteAccountEffect') }}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <Field>
            <FieldLabel :for="id + '-confirm'">{{ i18n.t(row.email ? 'managerDeleteTypeEmail' : 'managerDeleteTypeId') }}</FieldLabel>
            <Input :id="id + '-confirm'" v-model="typed" autocomplete="off" spellcheck="false" autocapitalize="off" dir="ltr" :disabled="busy" />
          </Field>
          <WorkspaceNotice v-if="error" tone="error" :text="i18n.t(error)" />
          <AlertDialogFooter>
            <AlertDialogCancel :disabled="busy">{{ i18n.t('commonCancel') }}</AlertDialogCancel>
            <Button type="submit" variant="destructive" :disabled="busy || !confirmed">
              <Spinner v-if="busy" aria-hidden="true" />{{ i18n.t('managerDeleteAccount') }}
            </Button>
          </AlertDialogFooter>
        </form>
      </AlertDialogContent>
    </AlertDialog>
  </Card>
</template>
