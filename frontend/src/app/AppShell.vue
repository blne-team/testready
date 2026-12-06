<script setup lang="ts">
import { computed, onMounted, watch } from 'vue'
import { useRoute } from 'vue-router'
import { cn } from 'cn'
import 'vue-sonner/style.css'
import { toast } from 'vue-sonner'
import { localeDirection } from '@/i18n/messages'
import { useI18nStore } from '@/i18n/store'
import { Button } from '@/ui/components/button'
import { Toaster } from '@/ui/components/sonner'
import { useTheme } from '@/ui/theme'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import PhoneNavigation from './PhoneNavigation.vue'
import SiteHeader from './SiteHeader.vue'
import { useHostedSession } from './session'

const i18n = useI18nStore()
const route = useRoute()
const session = useHostedSession()
useTheme()
const layout = computed(() => route.meta.layout ?? 'page')

/**
 * The main region's frame for each layout declared in the router. Practice and Search widen when the tutor opens
 * beside the work; `study` fills the height below the header and the page supplies its own controls; `area` pages
 * bring their own sidebar frame.
 */
const mainLayout = {
  page: 'mx-auto max-w-6xl px-4 py-6 sm:px-6 sm:py-9 has-[[data-tutor-card]]:max-w-360',
  tool: 'mx-auto max-w-5xl px-3 py-4 sm:px-6 sm:py-7 xl:max-w-6xl has-[[data-tutor-card]]:max-w-360',
  study: 'flex min-h-0 flex-col',
  area: '',
} as const
// After mounting, so the Toaster below has subscribed when a failed sign-in from the start-up route reports it.
onMounted(() => watch(() => session.signInFailed, failed => {
  if (!failed) return
  toast.error(i18n.t('savedSignInFailed'))
  session.signInFailed = false
}, { immediate: true }))

const framed = computed(() => layout.value === 'page' || layout.value === 'tool')

void session.read().catch(() => {})
</script>

<template>
  <div :class="cn('flex flex-col bg-background text-foreground', layout === 'study' ? 'h-dvh overflow-hidden' : 'min-h-dvh')">
    <SiteHeader />
    <div v-if="i18n.unavailableLocale" class="mx-auto w-full max-w-6xl px-4 pt-4 sm:px-6">
      <WorkspaceNotice tone="error" :text="i18n.t('localeUnavailable', { language: i18n.languageName(i18n.unavailableLocale) })">
        <Button variant="outline" size="sm" type="button" @click="i18n.retry()">{{ i18n.t('savedRetry') }}</Button>
      </WorkspaceNotice>
    </div>
    <main :class="cn('w-full flex-1', mainLayout[layout])">
      <RouterView />
    </main>
    <footer v-if="framed" class="mx-auto flex w-full max-w-360 flex-wrap items-center gap-x-5 gap-y-2 px-3 py-5 text-sm text-muted-foreground sm:px-6">
      <span>© {{ i18n.t('appName') }}</span>
      <RouterLink class="hover:text-foreground hover:underline" :to="{ name: 'privacy' }">{{ i18n.t('privacyTitle') }}</RouterLink>
      <RouterLink class="hover:text-foreground hover:underline" :to="{ name: 'terms' }">{{ i18n.t('termsTitle') }}</RouterLink>
    </footer>
    <PhoneNavigation v-if="layout !== 'study'" />
    <Toaster position="top-center" :offset="{ top: 'calc(var(--site-header-height) + 0.5rem)' }"
      :mobile-offset="{ top: 'calc(var(--site-header-height) + 0.5rem)' }" :dir="localeDirection(i18n.locale)" />
  </div>
</template>
