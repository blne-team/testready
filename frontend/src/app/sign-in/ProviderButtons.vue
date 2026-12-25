<script setup lang="ts">
import type { RequestMessage } from '../requests/useRequestTask'
import { computed, shallowRef, watch } from 'vue'
import { toast } from 'vue-sonner'
import type { HostedErrorCode, ProviderSignInPurpose, SignInProvider } from '@testready/shared'
import { useI18nStore } from '@/i18n/store'
import { Button } from '@/ui/components/button'
import { Spinner } from '@/ui/components/spinner'
import { domainIcons as domain } from '@/ui/domainIcons'
import { useProviderSignIn } from './providerSignIn'
import { useSession } from '../access/session'

/**
 * One button per external sign-in provider (the site's, or the `providers` given), each sending the browser to that
 * provider for `purpose`: to sign in ("Continue with …"), to claim the one-time link `token`, to join `organization`, or to link the provider
 * account in Settings ("Link …"). The provider brings the browser back to `returnTo`. Only the clicked button spins; all of
 * them wait while one starts or while `disabled`. A start that fails shows as a toast, as passkey sign-in does, unless the
 * parent shows it on its page (`@failure`, as the join page does for a link that is no longer valid). `stacked` lays the
 * buttons out full width, one per row. The parent hears `busy-change` to hold its other controls.
 */
const props = defineProps<{
  purpose: ProviderSignInPurpose
  token?: string
  /** The organization to join, by its id, for `register`. */
  organization?: string
  returnTo: string
  label: 'signInContinueWith' | 'settingsIdentityLink'
  providers?: readonly SignInProvider[]
  disabled?: boolean
  stacked?: boolean
  /** Declared as a prop so the buttons know whether the parent shows a failure itself. */
  onFailure?: (failure: { code?: HostedErrorCode; message: RequestMessage }) => void
}>()
const emit = defineEmits<{ 'busy-change': [busy: boolean] }>()
const i18n = useI18nStore()
const session = useSession()
const provider = useProviderSignIn()
const pending = shallowRef<string>()
const offered = computed(() => props.providers ?? session.providers)
watch(provider.busy, value => emit('busy-change', value), { flush: 'sync' })
watch(provider.message, message => {
  if (!message) return
  if (props.onFailure) props.onFailure({ code: provider.failure.value?.code, message })
  else toast.error(i18n.t(message))
})

function start(id: string) {
  if (props.disabled) return
  pending.value = id
  return provider.start({ provider: id, purpose: props.purpose, token: props.token, organization: props.organization, returnTo: props.returnTo })
}
</script>

<template>
  <div :class="stacked ? 'grid gap-2' : 'flex flex-wrap gap-2'">
    <Button v-for="option in offered" :key="option.id" :size="stacked ? 'default' : 'sm'" variant="outline" type="button"
      :disabled="disabled || provider.busy.value" @click="start(option.id)">
      <Spinner v-if="provider.busy.value && pending === option.id" /><domain.linkedIdentity v-else aria-hidden="true" />
      {{ i18n.t(label, { name: option.name }) }}
    </Button>
  </div>
</template>
