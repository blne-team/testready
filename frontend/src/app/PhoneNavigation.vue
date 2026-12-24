<script setup lang="ts">
import { cn } from 'cn'
import { useI18nStore } from '@/i18n/store'
import { useNavigation } from './useNavigation'

/** The pages of the area the person is in, in a bar under their thumb; it appears once there is more than one. */
const i18n = useI18nStore()
const { area, isCurrent, to } = useNavigation()
</script>

<template>
  <nav v-if="area && area.pages.length > 1" class="sticky bottom-0 z-30 shrink-0 border-t bg-background/95 pb-[env(safe-area-inset-bottom)] backdrop-blur-lg md:hidden"
    :aria-label="i18n.t('navPrimary')">
    <ul class="mx-auto flex max-w-lg items-stretch">
      <li v-for="item in area.pages" :key="item.route" class="min-w-0 flex-1">
        <RouterLink :to="to(item)" :aria-current="isCurrent(item) ? 'page' : undefined"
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
