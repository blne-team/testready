<script setup lang="ts">
import { computed } from 'vue'
import { useRoute } from 'vue-router'
import { useTitle } from '@vueuse/core'
import { cn } from 'cn'
import { Search } from '@lucide/vue'
import 'vue-sonner/style.css'
import { localeDirection } from '@/i18n/messages'
import { useI18nStore } from '@/i18n/store'
import { SidebarMenu, SidebarMenuButton, SidebarMenuItem } from '@/ui/components/sidebar'
import { Toaster } from '@/ui/components/sonner'
import { useTheme } from '@/ui/theme'
import AskAboutThis from '@/assistant/entries/AskAboutThis.vue'
import AssistantButton from '@/assistant/entries/AssistantButton.vue'
import AssistantPanel from '@/assistant/panel/AssistantPanel.vue'
import { useAssistant } from '@/assistant/useAssistant'
import AccessGate from '../access/AccessGate.vue'
import AccountMenu from './AccountMenu.vue'
import AreaLayout from './AreaLayout.vue'
import AreaLinks from './AreaLinks.vue'
import { commandMenuOpen } from './commandMenu'
import CommandMenu from './CommandMenu.vue'
import { useOrganization } from '../access/organization'
import OrganizationMenu from './OrganizationMenu.vue'
import { usePageAccess } from '../access/pageAccess'
import PhoneNavigation from './PhoneNavigation.vue'
import RetryNotice from '../requests/RetryNotice.vue'
import SiteHeader from './SiteHeader.vue'
import { useNavigation } from './useNavigation'

const i18n = useI18nStore()
const route = useRoute()
const access = usePageAccess()
const assistant = useAssistant()
useTheme()
// Tabs may show different organizations, so each says which it is in.
const organization = useOrganization()
useTitle(computed(() => organization.current ? `${organization.current.organization.name} · ${i18n.t('appName')}` : `${i18n.t('appName')} · ${i18n.t('appSubtitle')}`))
/** A page the gate holds back (the session check, sign-in, a denial) is framed as a reading column whatever its own layout. */
const layout = computed(() => access.state.value === 'open' ? route.meta.layout ?? 'page' : 'page')

/** The main region's frame for each layout the router declares; `study` fills the window with the page's own controls and `bare` is the page alone. */
const mainLayout = {
  page: 'page-column py-6 sm:py-9',
  study: 'flex min-h-0 flex-col',
  bare: '',
} as const
const framed = computed(() => layout.value === 'page')
/**
 * Pages of an organization have its navigation beside them, folded to icons while the page needs the room, and from the
 * start: while it opens the frame is there already, so that nothing moves or closes under the person's hand.
 */
const { area } = useNavigation()
const beside = computed(() => layout.value !== 'bare' && (!!area.value || (route.meta.for === 'member' && access.state.value === 'checking')))
</script>

<template>
  <!-- What sticks below the header asks for its height, which is none where there is no header. -->
  <div :class="cn('flex flex-col bg-background text-foreground max-md:has-[.phone-navigation]:[--phone-navigation-height:4rem]', layout === 'study' ? 'h-dvh overflow-hidden' : 'min-h-dvh', framed ? beside && 'md:[--site-header-height:0px]' : '[--site-header-height:0px]')">
    <AreaLayout :label="i18n.t('navPrimary')" :collapsed="route.meta.layout === 'study'" fill>
      <template v-if="beside" #header>
        <SidebarMenu>
          <SidebarMenuItem><OrganizationMenu sidebar /></SidebarMenuItem>
          <SidebarMenuItem>
            <SidebarMenuButton variant="outline" class="text-muted-foreground pointer-coarse:h-11" :tooltip="i18n.t('navFind')" aria-haspopup="dialog" aria-keyshortcuts="Control+K Meta+K" @click="commandMenuOpen = true">
              <Search aria-hidden="true" /><span>{{ i18n.t('navFind') }}</span>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </template>
      <template v-if="beside" #sidebar><AreaLinks /></template>
      <template v-if="beside" #footer>
        <SidebarMenu>
          <SidebarMenuItem><AccountMenu sidebar /></SidebarMenuItem>
        </SidebarMenu>
      </template>
      <SiteHeader v-if="framed" :class="beside && 'md:hidden'" />
      <div v-if="i18n.unavailableLocale" class="page-column pt-4">
        <RetryNotice :message="{ key: 'localeUnavailable', named: { language: i18n.languageName(i18n.unavailableLocale) } }" @retry="i18n.retry()" />
      </div>
      <!-- On a phone the page keeps to the room above the assistant's sheet: a lecture's board fits in it, and the end of a page scrolls there. -->
      <main :class="cn('w-full flex-1', mainLayout[layout], assistant.shown && 'max-lg:pb-[62dvh]')">
        <AccessGate />
      </main>
      <footer v-if="framed" class="page-column flex flex-wrap items-center gap-x-5 gap-y-2 py-5 text-sm text-muted-foreground">
        <span>© {{ i18n.t('appName') }}</span>
        <RouterLink class="inline-flex min-h-6 items-center hover:text-foreground hover:underline" :to="{ name: 'privacy' }">{{ i18n.t('privacyTitle') }}</RouterLink>
        <RouterLink class="inline-flex min-h-6 items-center hover:text-foreground hover:underline" :to="{ name: 'terms' }">{{ i18n.t('termsTitle') }}</RouterLink>
      </footer>
      <PhoneNavigation v-if="framed" />
      <template #beside><AssistantPanel v-if="assistant.shown" /></template>
    </AreaLayout>
    <AssistantButton />
    <AskAboutThis />
    <CommandMenu v-if="beside" />
    <Toaster position="top-center" :offset="{ top: 'calc(var(--site-header-height) + 0.5rem)' }"
      :mobile-offset="{ top: 'calc(var(--site-header-height) + 0.5rem)' }" :dir="localeDirection(i18n.locale)" />
  </div>
</template>
