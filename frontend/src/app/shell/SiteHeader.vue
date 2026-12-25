<script setup lang="ts">
import { Search } from '@lucide/vue'
import { useI18nStore } from '@/i18n/store'
import { Button } from '@/ui/components/button'
import { Skeleton } from '@/ui/components/skeleton'
import AccountMenu from './AccountMenu.vue'
import { commandMenuOpen } from './commandMenu'
import LanguageMenu from './LanguageMenu.vue'
import OrganizationMenu from './OrganizationMenu.vue'
import { useSession } from '../access/session'
import SidebarToggle from './SidebarToggle.vue'
import SignInButton from '../sign-in/SignInButton.vue'
import { useNavigation } from './useNavigation'

/**
 * Where the person is, and their account: on every page outside an organization, and in one on phones, where it opens the
 * sidebar as a sheet.
 */
const i18n = useI18nStore()
const session = useSession()
const { area } = useNavigation()
</script>

<template>
  <header class="sticky top-0 z-30 shrink-0 border-b bg-background/90 pt-[env(safe-area-inset-top)] backdrop-blur-lg">
    <div class="page-column flex h-(--site-header-height) items-center gap-3">
      <SidebarToggle v-if="area" class="-ms-2" />
      <OrganizationMenu />
      <div class="ms-auto flex shrink-0 items-center gap-1">
        <Button v-if="area" variant="ghost" size="icon" class="pointer-coarse:size-11" :aria-label="i18n.t('navFind')" aria-haspopup="dialog" @click="commandMenuOpen = true"><Search aria-hidden="true" /></Button>
        <LanguageMenu v-if="session.account === null" />
        <Skeleton v-if="session.account === undefined" class="size-8 rounded-full" />
        <AccountMenu v-else-if="session.account" />
        <SignInButton v-else />
      </div>
    </div>
  </header>
</template>
