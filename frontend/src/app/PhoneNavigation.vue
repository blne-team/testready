<script setup lang="ts">
import { cn } from 'cn'
import { useI18nStore } from '@/i18n/store'
import { useSiteNavigation } from './useSiteNavigation'

/** The phone navigation bar with the learner destinations; it appears once there is more than one place to go. */
const i18n = useI18nStore()
const { learner, isCurrent } = useSiteNavigation()
</script>

<template>
  <nav v-if="learner.length > 1" class="sticky bottom-0 z-30 shrink-0 border-t bg-background/95 pb-[env(safe-area-inset-bottom)] backdrop-blur-lg md:hidden"
    :aria-label="i18n.t('navPrimary')">
    <ul class="mx-auto flex max-w-lg items-stretch">
      <li v-for="item in learner" :key="item.id" class="min-w-0 flex-1">
        <RouterLink :to="item.to" :aria-current="isCurrent(item) ? 'page' : undefined"
          class="group flex min-h-16 flex-col items-center justify-center gap-1 px-0.5 py-1.5 text-xs leading-tight font-medium text-muted-foreground focus-visible:outline-none aria-[current=page]:text-foreground">
          <span :class="cn('grid h-7 w-12 place-items-center rounded-full transition-colors group-focus-visible:ring-3 group-focus-visible:ring-ring/50',
            isCurrent(item) && 'bg-secondary text-secondary-foreground')">
            <component :is="item.icon" class="size-5" aria-hidden="true" />
          </span>
          <span class="line-clamp-2 max-w-full text-center hyphens-auto wrap-break-word">{{ i18n.t(item.label) }}</span>
        </RouterLink>
      </li>
    </ul>
  </nav>
</template>
