<script setup lang="ts">
import { computed, ref } from 'vue'
import { useRoute } from 'vue-router'
import { useI18nStore } from '@/i18n/store'
import { Button } from '@/ui/components/button'
import { FieldSeparator } from '@/ui/components/field'
import { Spinner } from '@/ui/components/spinner'
import { domainIcons as domain } from '@/ui/domainIcons'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import ProviderButtons from './ProviderButtons.vue'
import { useHostedSession } from './session'
import { useSignIn } from './useSignIn'

/**
 * The ways to sign in on this page: a passkey, and a "Continue with" button for each external provider the site offers,
 * which comes back to the current page. A site with no providers shows the passkey button alone. Below them, a visitor
 * without an account learns how to get one: by continuing with a provider when the site lets people register (with an
 * email in one of its allowed domains, when it names any), else through an invitation.
 */
const i18n = useI18nStore()
const route = useRoute()
const session = useHostedSession()
const passkey = useSignIn()
const providerBusy = ref(false)
const joinHint = computed(() => {
  const { registration, allowedDomains, providers } = session.siteSignIn
  if (!registration || !providers.length) return i18n.t('signInInvitationHint')
  if (!allowedDomains.length) return i18n.t('signInRegistrationHint')
  // Each `@domain` is isolated left to right, so a right-to-left sentence keeps the `@` in front of its domain.
  const domains = allowedDomains.map(domain => `\u2066@${domain}\u2069`)
  return i18n.t('signInRegistrationDomainsHint', { domains: i18n.formatList(domains, 'disjunction') })
})
</script>

<template>
  <div class="grid gap-3">
    <div class="flex flex-wrap gap-2">
      <Button size="sm" type="button" :disabled="passkey.busy.value || providerBusy" @click="passkey.signIn">
        <Spinner v-if="passkey.busy.value" /><domain.passkey v-else aria-hidden="true" />
        {{ i18n.t(session.siteSignIn.providers.length ? 'signInWithPasskey' : 'savedSignIn') }}
      </Button>
    </div>
    <template v-if="session.siteSignIn.providers.length">
      <FieldSeparator class="max-w-xs">{{ i18n.t('signInOr') }}</FieldSeparator>
      <ProviderButtons purpose="sign_in" :return-to="route.fullPath" label="signInContinueWith" :disabled="passkey.busy.value"
        @busy-change="providerBusy = $event" />
    </template>
    <WorkspaceNotice v-if="passkey.message.value" tone="error" :text="i18n.t(passkey.message.value)" />
    <WorkspaceNotice v-else-if="passkey.notice.value" :text="i18n.t(passkey.notice.value)" />
    <p class="text-sm text-muted-foreground">{{ joinHint }}</p>
  </div>
</template>
