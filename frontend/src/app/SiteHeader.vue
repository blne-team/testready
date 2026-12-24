<script setup lang="ts">
import { cn } from 'cn'
import { useI18nStore } from '@/i18n/store'
import { buttonVariants } from '@/ui/components/button'
import { Skeleton } from '@/ui/components/skeleton'
import AccountMenu from './AccountMenu.vue'
import AreaLinks from './AreaLinks.vue'
import LanguageMenu from './LanguageMenu.vue'
import OrganizationMenu from './OrganizationMenu.vue'
import { useSession } from './session'
import SignInButton from './SignInButton.vue'
import { useNavigation } from './useNavigation'

/**
 * Where the person is and where they can go: the organization, its areas when they have more than one, and the pages of
 * the area they are in. Phones have those pages in the bar at the bottom.
 */
const i18n = useI18nStore()
const session = useSession()
const { areas, area, to } = useNavigation()
</script>

<template>
  <header class="sticky top-0 z-30 shrink-0 border-b bg-background/90 pt-[env(safe-area-inset-top)] backdrop-blur-lg">
    <div class="mx-auto flex h-(--site-header-height) w-full max-w-5xl items-center gap-3 px-4 sm:px-6">
      <OrganizationMenu />
      <nav v-if="areas.length > 1" class="flex gap-1" :aria-label="i18n.t('navAreas')">
        <RouterLink v-for="entry in areas" :key="entry.id" :to="to(entry.pages[0]!)" :aria-current="entry.id === area?.id ? 'true' : undefined"
          :class="cn(buttonVariants({ variant: 'ghost' }), entry.id === area?.id && 'bg-secondary text-secondary-foreground hover:bg-secondary')">
          {{ i18n.t(entry.label) }}
        </RouterLink>
      </nav>
      <AreaLinks v-else-if="area" :pages="area.pages" :label="i18n.t('navPrimary')" class="hidden md:flex" />
      <div class="ms-auto flex shrink-0 items-center gap-1">
        <LanguageMenu />
        <Skeleton v-if="session.account === undefined" class="size-8 rounded-full" />
        <AccountMenu v-else-if="session.account" />
        <SignInButton v-else />
      </div>
    </div>
    <div v-if="areas.length > 1 && area" class="mx-auto hidden w-full max-w-5xl px-4 pb-2 sm:px-6 md:block">
      <AreaLinks :pages="area.pages" :label="i18n.t(area.label)" />
    </div>
  </header>
</template>
