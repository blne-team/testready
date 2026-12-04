<script setup lang="ts">
import { computed, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { cn } from 'cn'
import 'vue-sonner/style.css'
import { localeDirection } from '@/i18n/messages'
import { useI18nStore } from '@/i18n/store'
import { Toaster } from '@/ui/components/sonner'
import PhoneNavigation from './PhoneNavigation.vue'
import SiteHeader from './SiteHeader.vue'
import { useHostedSession } from './session'

const i18n = useI18nStore()
const route = useRoute()
const router = useRouter()
const session = useHostedSession()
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
const framed = computed(() => layout.value === 'page' || layout.value === 'tool')

// The session response carries the account and the site's languages; read it once at start-up. Re-read it when the
// learner enters an area whose access may have changed since, so a new grant or revocation shows without reloading.
void session.read().catch(() => {})
const refreshOn = ['/mine', '/my-practice', '/learning', '/manager']
const areaOf = (path: string) => refreshOn.find(prefix => path === prefix || path.startsWith(prefix + '/'))
void router.isReady().then(() => watch(() => route.path, (path, previous) => {
  const area = areaOf(path)
  if (area && area !== areaOf(previous) && session.account) void session.refresh().catch(() => {})
}, { flush: 'sync' }))
</script>

<template>
  <div :class="cn('flex flex-col bg-background text-foreground', layout === 'study' ? 'h-dvh overflow-hidden' : 'min-h-dvh')">
    <SiteHeader />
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
