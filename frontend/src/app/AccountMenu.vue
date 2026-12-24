<script setup lang="ts">
import { computed, watch } from 'vue'
import { useRouter } from 'vue-router'
import { CircleUser, LogOut, Settings } from '@lucide/vue'
import { toast } from 'vue-sonner'
import { useI18nStore } from '@/i18n/store'
import { Avatar, AvatarFallback } from '@/ui/components/avatar'
import { Button } from '@/ui/components/button'
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger,
} from '@/ui/components/dropdown-menu'
import { useRequestTask } from './useRequestTask'
import { useSession } from './session'

/** Who is signed in, their settings, and signing out. */
const i18n = useI18nStore()
const router = useRouter()
const session = useSession()
const { busy, message, run } = useRequestTask()
watch(message, key => key && toast.error(i18n.t(key)))

const initial = computed(() => session.account?.name.trim().charAt(0).toLocaleUpperCase(i18n.locale))

function signOut() {
  return run(async signal => {
    await session.signOut(signal)
    if (!signal.aborted) await router.replace({ name: 'start' })
  }, 'savedSignOutFailed')
}
</script>

<template>
  <DropdownMenu v-if="session.account">
    <DropdownMenuTrigger as-child>
      <Button variant="ghost" size="icon" class="rounded-full" :aria-label="`${session.account.name} · ${i18n.t('accountTitle')}`">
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
      </DropdownMenuLabel>
      <DropdownMenuSeparator />
      <DropdownMenuGroup>
        <DropdownMenuItem as-child>
          <RouterLink :to="{ name: 'settings' }"><Settings aria-hidden="true" />{{ i18n.t('settingsTitle') }}</RouterLink>
        </DropdownMenuItem>
      </DropdownMenuGroup>
      <DropdownMenuSeparator />
      <DropdownMenuItem :disabled="busy" @select="signOut">
        <LogOut class="rtl:rotate-180" aria-hidden="true" />{{ i18n.t('savedSignOut') }}
      </DropdownMenuItem>
    </DropdownMenuContent>
  </DropdownMenu>
</template>
