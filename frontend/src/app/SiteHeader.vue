<script setup lang="ts">
import { watch } from 'vue'
import { LogIn } from '@lucide/vue'
import { cn } from 'cn'
import { toast } from 'vue-sonner'
import { useI18nStore } from '@/i18n/store'
import { Button, buttonVariants } from '@/ui/components/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '@/ui/components/dialog'
import { Separator } from '@/ui/components/separator'
import { Skeleton } from '@/ui/components/skeleton'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/ui/components/tooltip'
import AccountMenu from './AccountMenu.vue'
import LanguageMenu from './LanguageMenu.vue'
import { product } from './product'
import { useHostedSession } from './session'
import { useSignIn } from './useSignIn'
import { useSiteNavigation } from './useSiteNavigation'
import SignInOptions from './SignInOptions.vue'

/**
 * Brand, the primary navigation, language and account. Phones use the bottom bar; from medium width the links show
 * as icons with tooltips, and with their labels once there is room (xl). Signed-out visitors get a passkey sign-in button,
 * or a dialog with every way to sign in when the site also offers external providers.
 */
const i18n = useI18nStore()
const session = useHostedSession()
const { learner, manager, isCurrent } = useSiteNavigation()
const { busy: signingIn, message, notice, signIn } = useSignIn()
watch(message, key => key && toast.error(i18n.t(key)))
watch(notice, key => key && toast.info(i18n.t(key)))

const linkClass = (current: boolean) => cn(buttonVariants({ variant: 'ghost', size: 'sm' }), 'text-muted-foreground',
  current && 'bg-secondary text-secondary-foreground hover:bg-secondary hover:text-secondary-foreground')
</script>

<template>
  <header class="sticky top-0 z-30 shrink-0 border-b bg-background/90 pt-[env(safe-area-inset-top)] backdrop-blur-lg">
    <div class="mx-auto flex h-(--site-header-height) w-full max-w-360 items-center gap-2 px-3 sm:px-6">
      <RouterLink :to="{ name: 'exams' }" class="flex shrink-0 items-center gap-2.5 rounded-md focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none">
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
          <template v-if="session.account === null">
            <Dialog v-if="session.siteSignIn.providers.length">
              <DialogTrigger as-child>
                <Button size="sm"><LogIn class="rtl:rotate-180" aria-hidden="true" />{{ i18n.t('savedSignIn') }}</Button>
              </DialogTrigger>
              <DialogContent class="sm:max-w-sm">
                <DialogHeader>
                  <DialogTitle>{{ i18n.t('signInDialogTitle') }}</DialogTitle>
                  <DialogDescription>{{ i18n.t('signInDialogHint') }}</DialogDescription>
                </DialogHeader>
                <SignInOptions />
              </DialogContent>
            </Dialog>
            <Button v-else size="sm" :disabled="signingIn" @click="signIn">
              <LogIn class="rtl:rotate-180" aria-hidden="true" />{{ i18n.t('savedSignIn') }}
            </Button>
          </template>
          <AccountMenu />
        </template>
      </div>
    </div>
  </header>
</template>
