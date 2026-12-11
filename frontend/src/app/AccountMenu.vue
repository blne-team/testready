<script setup lang="ts">
import { computed, watch } from 'vue'
import { useRouter } from 'vue-router'
import { CircleUser, LogOut, Settings, SunMoon } from '@lucide/vue'
import { toast } from 'vue-sonner'
import type { HostedAccount } from '@testready/shared'
import type { MessageKey } from '@/i18n/messages'
import { useI18nStore } from '@/i18n/store'
import { Avatar, AvatarFallback } from '@/ui/components/avatar'
import { Button } from '@/ui/components/button'
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuSub,
  DropdownMenuSubContent, DropdownMenuSubTrigger, DropdownMenuTrigger,
} from '@/ui/components/dropdown-menu'
import { themes, useTheme } from '@/ui/theme'
import { useHostedSession } from './session'
import { useRequestTask } from './useRequestTask'
import { useSiteNavigation } from './useSiteNavigation'

/**
 * The account menu: who is signed in, Settings, the display theme and signing out. It shows only while signed in; the
 * header offers signed-out visitors the sign-in button instead. On phones it also opens the manager workspace, which has
 * no place in the phone navigation bar.
 */
const i18n = useI18nStore()
const router = useRouter()
const session = useHostedSession()
const { manager } = useSiteNavigation()
const { theme } = useTheme()
const { busy, message, run } = useRequestTask()
watch(message, key => key && toast.error(i18n.t(key)))

const roleLabels = { owner: 'managerOwner', manager: 'managerStaff', learner: 'managerLearner' } as const satisfies Record<HostedAccount['role'], MessageKey>
const initial = computed(() => session.account?.name.trim().charAt(0).toLocaleUpperCase(i18n.locale))

function signOut() {
  return run(async signal => {
    await session.signOut(signal)
    if (!signal.aborted) await router.replace({ name: 'exams' })
  }, 'savedSignOutFailed')
}
</script>

<template>
  <DropdownMenu v-if="session.account">
    <DropdownMenuTrigger as-child>
      <Button variant="ghost" size="icon" class="rounded-full" :aria-label="i18n.t('accountTitle')">
        <Avatar class="size-8">
          <AvatarFallback class="bg-secondary text-sm font-semibold text-secondary-foreground">
            <template v-if="initial">{{ initial }}</template>
            <CircleUser v-else aria-hidden="true" />
          </AvatarFallback>
        </Avatar>
      </Button>
    </DropdownMenuTrigger>
    <DropdownMenuContent align="end" class="w-64">
      <DropdownMenuLabel class="font-normal">
        <p class="truncate text-sm font-medium"><bdi>{{ session.account.name }}</bdi></p>
        <p v-if="session.account.email" class="truncate text-xs text-muted-foreground"><bdi>{{ session.account.email }}</bdi></p>
        <p class="text-xs text-muted-foreground">{{ i18n.t(roleLabels[session.account.role]) }}</p>
      </DropdownMenuLabel>
      <DropdownMenuSeparator />
      <DropdownMenuGroup>
        <DropdownMenuItem v-if="manager" as-child class="md:hidden">
          <RouterLink :to="manager.to"><component :is="manager.icon" aria-hidden="true" />{{ i18n.t(manager.label) }}</RouterLink>
        </DropdownMenuItem>
        <DropdownMenuItem as-child>
          <RouterLink :to="{ name: 'settings' }"><Settings aria-hidden="true" />{{ i18n.t('settingsTitle') }}</RouterLink>
        </DropdownMenuItem>
        <DropdownMenuSub>
          <DropdownMenuSubTrigger><SunMoon aria-hidden="true" />{{ i18n.t('settingsTheme') }}</DropdownMenuSubTrigger>
          <DropdownMenuSubContent>
            <DropdownMenuItem v-for="option in themes" :key="option.value" role="menuitemradio" :aria-checked="theme === option.value"
              :class="theme === option.value ? 'font-semibold text-primary' : undefined" @select="theme = option.value">
              <component :is="option.icon" aria-hidden="true" />{{ i18n.t(option.label) }}
            </DropdownMenuItem>
          </DropdownMenuSubContent>
        </DropdownMenuSub>
      </DropdownMenuGroup>
      <DropdownMenuSeparator />
      <DropdownMenuItem :disabled="busy" @select="signOut">
        <LogOut class="rtl:rotate-180" aria-hidden="true" />{{ i18n.t('savedSignOut') }}
      </DropdownMenuItem>
    </DropdownMenuContent>
  </DropdownMenu>
</template>
