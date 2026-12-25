<script setup lang="ts">
import { computed, watch } from 'vue'
import { useRouter } from 'vue-router'
import { CircleUser, Languages, LogOut, Settings } from '@lucide/vue'
import { toast } from 'vue-sonner'
import { useI18nStore } from '@/i18n/store'
import { Avatar, AvatarFallback } from '@/ui/components/avatar'
import { Button } from '@/ui/components/button'
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger, DropdownMenuTrigger,
} from '@/ui/components/dropdown-menu'
import { SidebarMenuButton } from '@/ui/components/sidebar'
import { initials } from '@/ui/text/initials'
import LanguageOptions from './LanguageOptions.vue'
import { useRequestTask } from '../requests/useRequestTask'
import { useSession } from '../access/session'

/** Who is signed in, their settings, the interface language, and signing out: a picture in the header, with their name in the `sidebar`. */
defineProps<{ sidebar?: boolean }>()
const i18n = useI18nStore()
const router = useRouter()
const session = useSession()
const { busy, message, run } = useRequestTask()
watch(message, key => key && toast.error(i18n.t(key)))

const initial = computed(() => session.account && initials(session.account.name, i18n.locale))

function signOut() {
  return run(async signal => {
    await session.signOut(signal)
    // This menu goes with its person, so having signed out is what counts, not whether it is still here.
    if (!session.account) await router.replace({ name: 'start' })
  }, 'savedSignOutFailed')
}
</script>

<template>
  <DropdownMenu v-if="session.account">
    <DropdownMenuTrigger as-child>
      <component :is="sidebar ? SidebarMenuButton : Button" v-bind="sidebar ? { size: 'lg' } : { variant: 'ghost', size: 'icon', class: 'rounded-full' }">
        <Avatar class="size-8" aria-hidden="true">
          <AvatarFallback class="bg-secondary text-sm font-semibold text-secondary-foreground">
            <template v-if="initial">{{ initial }}</template>
            <CircleUser v-else aria-hidden="true" />
          </AvatarFallback>
        </Avatar>
        <span :class="sidebar ? 'truncate' : 'sr-only'"><bdi>{{ session.account.name }}</bdi><span class="sr-only"> · {{ i18n.t('accountTitle') }}</span></span>
      </component>
    </DropdownMenuTrigger>
    <DropdownMenuContent align="end" class="w-64">
      <DropdownMenuLabel class="font-normal">
        <p class="truncate text-sm font-medium"><bdi>{{ session.account.name }}</bdi></p>
      </DropdownMenuLabel>
      <DropdownMenuSeparator />
      <DropdownMenuGroup>
        <DropdownMenuItem as-child>
          <RouterLink :to="{ name: 'settings' }"><Settings aria-hidden="true" />{{ i18n.t('settingsTitle') }}</RouterLink>
        </DropdownMenuItem>
        <DropdownMenuSub v-if="i18n.availableLocales.length > 1">
          <DropdownMenuSubTrigger><Languages aria-hidden="true" />{{ i18n.t('settingsLanguage') }}</DropdownMenuSubTrigger>
          <DropdownMenuSubContent><LanguageOptions /></DropdownMenuSubContent>
        </DropdownMenuSub>
      </DropdownMenuGroup>
      <DropdownMenuSeparator />
      <DropdownMenuItem :disabled="busy" @select="signOut">
        <LogOut class="rtl:rotate-180" aria-hidden="true" />{{ i18n.t('savedSignOut') }}
      </DropdownMenuItem>
    </DropdownMenuContent>
  </DropdownMenu>
</template>
