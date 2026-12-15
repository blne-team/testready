<script setup lang="ts">
import { computed, ref, shallowRef } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { toast } from 'vue-sonner'
import { startRegistration, type PublicKeyCredentialCreationOptionsJSON } from '@simplewebauthn/browser'
import type { AccountLinkPreview, HostedErrorCode } from '@testready/shared'
import { usePasskeyTask } from '@/app/passkeys'
import ProviderButtons from '@/app/ProviderButtons.vue'
import { useHostedSession } from '@/app/session'
import { useRequestTask, type RequestMessage } from '@/app/useRequestTask'
import { useI18nStore } from '@/i18n/store'
import PageHeader from '@/ui/PageHeader.vue'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import { Button } from '@/ui/components/button'
import { Card, CardContent } from '@/ui/components/card'
import { FieldSeparator } from '@/ui/components/field'
import { Spinner } from '@/ui/components/spinner'
import LoadingState from '@/ui/LoadingState.vue'
import { domainIcons as domain } from '@/ui/domainIcons'
import { accountApi } from './api'

/**
 * An invitation or recovery link (`/#/join/<token>`). The token leaves the address bar and history as the page opens and
 * stays only in memory, so reloading the page or going back cannot reuse it. The person sees whom the link is for and
 * creates a passkey, which claims the link and signs this browser in to the account. When the site offers external
 * providers, the person can instead link a provider account, which claims the link in the same way.
 */
const route = useRoute()
const router = useRouter()
const session = useHostedSession()
const i18n = useI18nStore()
const token = typeof route.params.token === 'string' ? route.params.token : ''
if (token) void router.replace({ name: 'join' })

const link = shallowRef<AccountLinkPreview>()
/** The options of the next passkey; a registration attempt uses them up, so a retry asks for new ones. */
let options: PublicKeyCredentialCreationOptionsJSON | undefined
const loading = useRequestTask()
const claim = usePasskeyTask()
const providerBusy = ref(false)
/** Why a provider sign-in failed to start, which can be that the link is no longer valid; the page shows it, not a toast. */
const providerFailure = ref<{ code?: HostedErrorCode; message: RequestMessage }>()
const invalid = computed(() => !token || providerFailure.value?.code === 'link_invalid'
  || [loading, claim].some(task => task.failure.value?.code === 'link_invalid'))
const title = computed(() => {
  if (!link.value) return i18n.t('joinTitle')
  return link.value.purpose === 'invitation' ? i18n.t('joinInvitationTitle') : i18n.t('joinRecoveryTitle')
})

async function preview(signal: AbortSignal) {
  const result = await accountApi.link(token, signal)
  if (signal.aborted) return
  link.value = result.link
  options = result.options
}

function load() {
  return loading.run(preview, 'joinLinkLoadError')
}

function create() {
  if (!link.value || invalid.value || providerBusy.value) return
  providerFailure.value = undefined
  return claim.run(async signal => {
    if (!options) await preview(signal)
    const optionsJSON = options
    options = undefined
    if (!optionsJSON || signal.aborted) return
    const credential = await startRegistration({ optionsJSON })
    if (signal.aborted) return
    // The passkey gets a plain name, which its owner can change in Settings.
    await accountApi.claimLink(token, { name: i18n.t('passkeyDefaultName'), credential }, signal)
    if (signal.aborted) return
    await session.signedIn()
    toast.success(i18n.t('joinDone'))
    await router.replace('/')
  }, 'joinClaimError')
}

/** A provider sign-in that starts replaces the outcome of the last attempt. */
function startProvider(busy: boolean) {
  providerBusy.value = busy
  if (!busy) return
  providerFailure.value = undefined
  claim.message.value = null
  claim.notice.value = null
}

if (token) void load()
</script>

<template>
  <section class="mx-auto w-full max-w-lg space-y-4">
    <PageHeader :title="title" />
    <WorkspaceNotice v-if="invalid" tone="error" :text="i18n.t('joinLinkInvalid')" />
    <WorkspaceNotice v-else-if="loading.message.value" tone="error" :text="i18n.t(loading.message.value)">
      <Button variant="outline" size="sm" :disabled="loading.busy.value" @click="load">{{ i18n.t('commonRetry') }}</Button>
    </WorkspaceNotice>
    <LoadingState v-else-if="!link" :label="i18n.t('joinChecking')" />
    <Card v-else>
      <CardContent>
        <form class="grid gap-5" @submit.prevent="create">
          <div class="grid gap-2 text-sm">
            <p>{{ i18n.t(link.purpose === 'invitation' ? 'joinInvitationIntro' : 'joinRecoveryIntro', { name: link.name }) }}</p>
            <p class="text-muted-foreground">{{ i18n.t('joinPasskeyExplain') }}</p>
            <p class="text-muted-foreground">
              {{ i18n.t(session.siteSignIn.providers.length ? 'joinSharedComputerProviders' : 'joinSharedComputer') }}
            </p>
          </div>
          <WorkspaceNotice v-if="session.account" :text="i18n.t('joinSignedInAs', { name: session.account.name })" />
          <WorkspaceNotice v-if="claim.message.value ?? providerFailure" tone="error" :text="i18n.t(claim.message.value ?? providerFailure!.message)" />
          <WorkspaceNotice v-else-if="claim.notice.value" :text="i18n.t(claim.notice.value)" />
          <div :class="session.siteSignIn.providers.length ? 'grid' : 'flex justify-end'">
            <Button type="submit" :disabled="claim.busy.value || providerBusy">
              <Spinner v-if="claim.busy.value" /><domain.passkey v-else aria-hidden="true" />{{ i18n.t('joinCreatePasskey') }}
            </Button>
          </div>
          <template v-if="session.siteSignIn.providers.length">
            <FieldSeparator class="*:data-[slot=field-separator-content]:bg-card">{{ i18n.t('signInOr') }}</FieldSeparator>
            <div class="grid gap-2">
              <ProviderButtons purpose="claim" :token="token" return-to="/" label="signInContinueWith" :disabled="claim.busy.value" stacked
                @busy-change="startProvider" @failure="providerFailure = $event" />
              <p class="text-sm text-muted-foreground">{{ i18n.t('joinProviderExplain') }}</p>
            </div>
          </template>
        </form>
      </CardContent>
    </Card>
  </section>
</template>
