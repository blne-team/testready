<script setup lang="ts">
import { computed } from 'vue'
import { useRoute } from 'vue-router'
import { cn } from 'cn'
import 'vue-sonner/style.css'
import { localeDirection } from '@/i18n/messages'
import { useI18nStore } from '@/i18n/store'
import { Button } from '@/ui/components/button'
import { Toaster } from '@/ui/components/sonner'
import { useTheme } from '@/ui/theme'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import AccessGate from './AccessGate.vue'
import { usePageAccess } from './pageAccess'
import PhoneNavigation from './PhoneNavigation.vue'
import SiteHeader from './SiteHeader.vue'

const i18n = useI18nStore()
const route = useRoute()
const access = usePageAccess()
useTheme()
/** A page the gate holds back (the session check, sign-in, a denial) is framed as a reading column whatever its own layout. */
const layout = computed(() => access.state.value === 'open' ? route.meta.layout ?? 'page' : 'page')

/**
 * The main region's frame for each layout declared in the router. A framed page widens while the tutor's side panel
 * (`TutorDock`) is open beside the work; `study` fills the height below the header and the page supplies its own
 * controls; `area` pages bring their own sidebar frame; `bare` is the page and nothing else.
 */
const mainLayout = {
  page: 'mx-auto max-w-6xl px-4 py-6 sm:px-6 sm:py-9 has-[.tutor-dock]:max-w-360',
  tool: 'mx-auto max-w-5xl px-3 py-4 sm:px-6 sm:py-7 xl:max-w-6xl has-[.tutor-dock]:max-w-360',
  study: 'flex min-h-0 flex-col',
  area: '',
  bare: '',
} as const
const framed = computed(() => layout.value === 'page' || layout.value === 'tool')
</script>

<template>
  <div :class="cn('flex flex-col bg-background text-foreground', layout === 'study' ? 'h-dvh overflow-hidden' : 'min-h-dvh')">
    <SiteHeader v-if="layout !== 'bare'" />
    <div v-if="i18n.unavailableLocale" class="mx-auto w-full max-w-6xl px-4 pt-4 sm:px-6">
      <WorkspaceNotice tone="error" :text="i18n.t('localeUnavailable', { language: i18n.languageName(i18n.unavailableLocale) })">
        <Button variant="outline" size="sm" type="button" @click="i18n.retry()">{{ i18n.t('commonRetry') }}</Button>
      </WorkspaceNotice>
    </div>
    <main :class="cn('w-full flex-1', mainLayout[layout])">
      <AccessGate />
    </main>
    <footer v-if="framed" class="mx-auto flex w-full max-w-360 flex-wrap items-center gap-x-5 gap-y-2 px-3 py-5 text-sm text-muted-foreground sm:px-6">
      <span>© {{ i18n.t('appName') }}</span>
      <RouterLink class="hover:text-foreground hover:underline" :to="{ name: 'privacy' }">{{ i18n.t('privacyTitle') }}</RouterLink>
      <RouterLink class="hover:text-foreground hover:underline" :to="{ name: 'terms' }">{{ i18n.t('termsTitle') }}</RouterLink>
    </footer>
    <PhoneNavigation v-if="layout !== 'study' && layout !== 'bare'" />
    <Toaster position="top-center" :offset="{ top: 'calc(var(--site-header-height) + 0.5rem)' }"
      :mobile-offset="{ top: 'calc(var(--site-header-height) + 0.5rem)' }" :dir="localeDirection(i18n.locale)" />
  </div>
</template>
