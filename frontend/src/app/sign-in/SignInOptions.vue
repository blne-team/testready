<script setup lang="ts">
import { computed, ref } from 'vue'
import { useRoute } from 'vue-router'
import type { PublicOrganization } from '@testready/shared'
import { useI18nStore } from '@/i18n/store'
import { Button } from '@/ui/components/button'
import { FieldSeparator } from '@/ui/components/field'
import { Spinner } from '@/ui/components/spinner'
import { domainIcons as domain } from '@/ui/domainIcons'
import ProviderButtons from './ProviderButtons.vue'
import { useSession } from '../access/session'
import { useSignIn } from './useSignIn'

/**
 * The ways to sign in on this page: a passkey, and a "Continue with" button for each external provider the platform
 * offers, which comes back here. Below them, a visitor without an account learns how to get one: where `organization`
 * lets people join by themselves, by continuing with a provider (with an email in one of its domains, when it names
 * any), else through an invitation.
 */
const props = defineProps<{ organization?: PublicOrganization }>()
const i18n = useI18nStore()
const route = useRoute()
const session = useSession()
const passkey = useSignIn()
const providerBusy = ref(false)
const joinable = computed(() => session.providers.length > 0 && props.organization?.registration.open ? props.organization : undefined)
const joinHint = computed(() => {
  if (!joinable.value) return i18n.t('signInInvitationHint')
  const { domains } = joinable.value.registration
  // Each `@domain` is isolated left to right, so a right-to-left sentence keeps the `@` in front of its domain.
  return domains.length ? i18n.t('signInRegistrationDomainsHint', { domains: i18n.formatList(domains.map(domain => `\u2066@${domain}\u2069`), 'disjunction') })
    : i18n.t('signInRegistrationHint')
})
</script>

<template>
  <div class="grid gap-3">
    <div class="flex flex-wrap gap-2">
      <Button type="button" :disabled="passkey.busy.value || providerBusy" @click="passkey.signIn">
        <Spinner v-if="passkey.busy.value" /><domain.passkey v-else aria-hidden="true" />
        {{ i18n.t(session.providers.length ? 'signInWithPasskey' : 'savedSignIn') }}
      </Button>
    </div>
    <template v-if="session.providers.length">
      <FieldSeparator class="max-w-xs">{{ i18n.t('signInOr') }}</FieldSeparator>
      <ProviderButtons :purpose="joinable ? 'register' : 'sign_in'" :organization="joinable?.organization.id" :return-to="route.fullPath" label="signInContinueWith"
        :disabled="passkey.busy.value" @busy-change="providerBusy = $event" />
    </template>
    <p class="text-sm text-muted-foreground">{{ joinHint }}</p>
  </div>
</template>
