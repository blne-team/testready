<script setup lang="ts">
import { computed, onUnmounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import { CircleUser, LogOut, Monitor, Moon, Settings, Sun, SunMoon } from '@lucide/vue'
import { toast } from 'vue-sonner'
import { useI18nStore } from '@/i18n/store'
import { Avatar, AvatarFallback } from '@/ui/components/avatar'
import { Button } from '@/ui/components/button'
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuSub,
  DropdownMenuSubContent, DropdownMenuSubTrigger, DropdownMenuTrigger,
} from '@/ui/components/dropdown-menu'
import { useHostedSession } from './session'
import { useSiteNavigation } from './useSiteNavigation'
import { useTheme, type Theme } from './useTheme'

/**
 * The account menu: who is signed in, Settings, the display theme and signing out. Signed-out visitors use it for
 * Settings and the theme. On phones it also opens the manager workspace, which has no place in the phone navigation bar.
 */
const i18n = useI18nStore()
const router = useRouter()
const session = useHostedSession()
const { manager } = useSiteNavigation()
const { theme, setTheme } = useTheme()
const controller = new AbortController()
const busy = ref(false)
onUnmounted(() => controller.abort())

const roleLabel = computed(() => ({ owner: 'managerOwner', manager: 'managerStaff', learner: 'managerLearner' } as const)[session.account?.role ?? 'learner'])
const initial = computed(() => session.account?.email?.trim().charAt(0).toLocaleUpperCase(i18n.locale))
const themes = [
  { value: 'system', label: 'themeSystem', icon: Monitor },
  { value: 'light', label: 'themeLight', icon: Sun },
  { value: 'dark', label: 'themeDark', icon: Moon },
] as const satisfies readonly { value: Theme; label: string; icon: unknown }[]

async function signOut() {
  if (busy.value) return
  busy.value = true
  try {
    await session.signOut(controller.signal)
    if (!controller.signal.aborted) await router.replace({ name: 'catalog' })
  } catch {
    if (!controller.signal.aborted) toast.error(i18n.t('savedSignOutFailed'))
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <DropdownMenu>
    <DropdownMenuTrigger as-child>
      <Button variant="ghost" size="icon" class="rounded-full" :aria-label="i18n.t('accountTitle')">
        <Avatar v-if="session.account" class="size-8">
          <AvatarFallback class="bg-secondary text-sm font-semibold text-secondary-foreground">
            <template v-if="initial">{{ initial }}</template>
            <CircleUser v-else aria-hidden="true" />
          </AvatarFallback>
        </Avatar>
        <CircleUser v-else class="size-6" aria-hidden="true" />
      </Button>
    </DropdownMenuTrigger>
    <DropdownMenuContent align="end" class="w-64">
      <template v-if="session.account">
        <DropdownMenuLabel class="font-normal">
          <p class="truncate text-sm font-medium">{{ session.account.email || i18n.t('accountTitle') }}</p>
          <p class="text-xs text-muted-foreground">{{ i18n.t(roleLabel) }}</p>
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
      </template>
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
              :class="theme === option.value ? 'font-semibold text-primary' : undefined" @select="setTheme(option.value)">
              <component :is="option.icon" aria-hidden="true" />{{ i18n.t(option.label) }}
            </DropdownMenuItem>
          </DropdownMenuSubContent>
        </DropdownMenuSub>
      </DropdownMenuGroup>
      <template v-if="session.account">
        <DropdownMenuSeparator />
        <DropdownMenuItem :disabled="busy" @select="signOut">
          <LogOut class="rtl:rotate-180" aria-hidden="true" />{{ i18n.t('savedSignOut') }}
        </DropdownMenuItem>
      </template>
    </DropdownMenuContent>
  </DropdownMenu>
</template>
