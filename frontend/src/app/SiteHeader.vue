<script setup lang="ts">
import { onUnmounted, ref } from 'vue'
import { useRoute } from 'vue-router'
import { LogIn } from '@lucide/vue'
import { cn } from 'cn'
import { toast } from 'vue-sonner'
import { useI18nStore } from '@/i18n/store'
import { Button, buttonVariants } from '@/ui/components/button'
import { Separator } from '@/ui/components/separator'
import { Skeleton } from '@/ui/components/skeleton'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/ui/components/tooltip'
import AccountMenu from './AccountMenu.vue'
import LanguageMenu from './LanguageMenu.vue'
import { product } from './product'
import { useHostedSession } from './session'
import { useSiteNavigation } from './useSiteNavigation'

/**
 * Brand, the primary navigation, language and account. Phones use the bottom bar; from medium width the links show
 * as icons with tooltips, and with their labels once there is room (xl).
 */
const i18n = useI18nStore()
const route = useRoute()
const session = useHostedSession()
const { learner, manager, isCurrent } = useSiteNavigation()
const controller = new AbortController()
const signingIn = ref(false)
onUnmounted(() => controller.abort())

const linkClass = (current: boolean) => cn(buttonVariants({ variant: 'ghost', size: 'sm' }), 'text-muted-foreground',
  current && 'bg-secondary text-secondary-foreground hover:bg-secondary hover:text-secondary-foreground')

async function signIn() {
  if (signingIn.value) return
  signingIn.value = true
  try {
    await session.signIn(route.fullPath, controller.signal)
  } catch {
    if (!controller.signal.aborted) toast.error(i18n.t('savedSignInFailed'))
  } finally {
    signingIn.value = false
  }
}
</script>

<template>
  <header class="sticky top-0 z-30 shrink-0 border-b bg-background/90 pt-[env(safe-area-inset-top)] backdrop-blur-lg">
    <div class="mx-auto flex h-(--site-header-height) w-full max-w-360 items-center gap-2 px-3 sm:px-6">
      <RouterLink :to="{ name: 'catalog' }" class="flex shrink-0 items-center gap-2.5 rounded-md focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none">
        <img :src="product.logo" alt="" class="size-9 rounded-lg" width="36" height="36" />
        <span class="hidden leading-tight lg:block">
          <span class="block font-semibold tracking-tight">{{ i18n.t('appName') }}</span>
          <span class="block text-xs text-muted-foreground">{{ i18n.t('appSubtitle') }}</span>
        </span>
        <span class="sr-only lg:hidden">{{ i18n.t('appName') }}</span>
      </RouterLink>

      <nav class="ms-4 hidden min-w-0 items-center gap-1 md:flex" :aria-label="i18n.t('navPrimary')">
        <template v-for="(item, index) in [...learner, ...(manager ? [manager] : [])]" :key="item.id">
          <Separator v-if="manager && index === learner.length" orientation="vertical" class="mx-1 data-[orientation=vertical]:h-5" />
          <Tooltip>
            <TooltipTrigger as-child>
              <RouterLink :to="item.to" :class="linkClass(isCurrent(item))" :aria-current="isCurrent(item) ? 'page' : undefined">
                <component :is="item.icon" aria-hidden="true" /><span class="sr-only xl:not-sr-only">{{ i18n.t(item.label) }}</span>
              </RouterLink>
            </TooltipTrigger>
            <TooltipContent class="xl:hidden">{{ i18n.t(item.label) }}</TooltipContent>
          </Tooltip>
        </template>
      </nav>

      <div class="ms-auto flex shrink-0 items-center gap-1">
        <LanguageMenu />
        <Skeleton v-if="session.account === undefined" class="size-8 rounded-full" />
        <template v-else>
          <Button v-if="session.account === null" size="sm" :disabled="signingIn" @click="signIn">
            <LogIn class="rtl:rotate-180" aria-hidden="true" />{{ i18n.t('savedSignIn') }}
          </Button>
          <AccountMenu />
        </template>
      </div>
    </div>
  </header>
</template>
