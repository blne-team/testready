<script setup lang="ts">
import { computed, shallowRef, watch } from 'vue'
import type { HostedErrorCode, ProviderSignInPurpose, SignInProvider } from '@testready/shared'
import { useI18nStore } from '@/i18n/store'
import { Button } from '@/ui/components/button'
import { Spinner } from '@/ui/components/spinner'
import { domainIcons as domain } from '@/ui/domainIcons'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import { useProviderSignIn } from './providerSignIn'
import { useHostedSession } from './session'

/**
 * One button per external sign-in provider (the site's, or the `providers` given), each sending the browser to that
 * provider for `purpose`: to sign in ("Continue with …"), to claim the one-time link `token`, or to link the provider
 * account in Settings ("Link …"). The provider brings the browser back to `returnTo`. Only the clicked button spins; all of
 * them wait while one starts or while `disabled`, and a start that fails shows its error below them. `stacked` lays the
 * buttons out full width, one per row. The parent hears `busy-change` to hold its other controls, and `failure` for a
 * refusal it handles itself, such as an invalid link.
 */
const props = defineProps<{
  purpose: ProviderSignInPurpose
  token?: string
  returnTo: string
  label: 'signInContinueWith' | 'settingsIdentityLink'
  providers?: readonly SignInProvider[]
  disabled?: boolean
  stacked?: boolean
}>()
const emit = defineEmits<{ 'busy-change': [busy: boolean]; failure: [code: HostedErrorCode | undefined] }>()
const i18n = useI18nStore()
const session = useHostedSession()
const provider = useProviderSignIn()
const pending = shallowRef<string>()
const offered = computed(() => props.providers ?? session.siteSignIn.providers)
watch(provider.busy, value => emit('busy-change', value), { flush: 'sync' })
watch(provider.failure, value => value && emit('failure', value.code))

function start(id: string) {
  if (props.disabled) return
  pending.value = id
  return provider.start({ provider: id, purpose: props.purpose, token: props.token, returnTo: props.returnTo })
}
</script>

<template>
  <div class="grid gap-3">
    <div :class="stacked ? 'grid gap-2' : 'flex flex-wrap gap-2'">
      <Button v-for="option in offered" :key="option.id" :size="stacked ? 'default' : 'sm'" variant="outline" type="button"
        :disabled="disabled || provider.busy.value" @click="start(option.id)">
        <Spinner v-if="provider.busy.value && pending === option.id" /><domain.linkedIdentity v-else aria-hidden="true" />
        {{ i18n.t(label, { name: option.name }) }}
      </Button>
    </div>
    <WorkspaceNotice v-if="provider.message.value" tone="error" :text="i18n.t(provider.message.value)" />
  </div>
</template>
