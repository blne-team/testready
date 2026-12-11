<script setup lang="ts">
import { onMounted } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { toast } from 'vue-sonner'
import { providerSignInResults, type ProviderSignInResult } from '@testready/shared'
import { useHostedSession } from '@/app/session'
import type { MessageKey } from '@/i18n/messages'
import { useI18nStore } from '@/i18n/store'
import { Spinner } from '@/ui/components/spinner'

/**
 * Where an external provider's sign-in comes back to (`/#/signed-in?result=…&to=…`): reports how it ended and returns to
 * the page it started from. The round trip was a full page load, so the app has already read the session afresh; a new
 * sign-in only needs telling to the other tabs.
 */
const route = useRoute()
const router = useRouter()
const session = useHostedSession()
const i18n = useI18nStore()

const outcomes = {
  signed_in: { tone: 'success', message: 'providerSignedIn' },
  joined: { tone: 'success', message: 'providerJoined' },
  registered: { tone: 'success', message: 'providerRegistered' },
  linked: { tone: 'success', message: 'providerLinked' },
  not_linked: { tone: 'error', message: 'providerNotLinked' },
  already_linked: { tone: 'error', message: 'providerAlreadyLinked' },
  link_invalid: { tone: 'error', message: 'joinLinkInvalid' },
  failed: { tone: 'error', message: 'signInFailed' },
} as const satisfies Record<ProviderSignInResult, { tone: 'success' | 'error'; message: MessageKey }>

const isResult = (value: unknown): value is ProviderSignInResult => providerSignInResults.some(result => result === value)
const { result, to } = route.query
const outcome = outcomes[isResult(result) ? result : 'failed']
const destination = typeof to === 'string' && to.startsWith('/') && !to.startsWith('//') ? to : '/'

// Once mounted, so the page's toaster is listening even when the app opens on this page.
onMounted(() => {
  if (result === 'signed_in' || result === 'joined' || result === 'registered') session.notifyChange()
  toast[outcome.tone](i18n.t(outcome.message))
  void router.replace(destination)
})
</script>

<template>
  <p role="status" class="flex items-center gap-2 text-sm text-muted-foreground"><Spinner />{{ i18n.t('providerFinishing') }}</p>
</template>
