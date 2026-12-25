<script setup lang="ts">
import { computed } from 'vue'
import { Ellipsis } from '@lucide/vue'
import { useI18nStore } from '@/i18n/store'
import { useSidebar } from '@/ui/components/sidebar'
import { useNavigation } from './useNavigation'

/**
 * The pages of the area the person is in, in a bar under their thumb; it appears once there is more than one. The words of
 * more than five do not fit, so then the last place opens the sidebar, which has them all.
 */
const i18n = useI18nStore()
const { area, isCurrent, to } = useNavigation()
const { openMobile, setOpenMobile } = useSidebar()
const places = 5
const shown = computed(() => area.value!.pages.length > places ? area.value!.pages.slice(0, places - 1) : area.value!.pages)
const hidden = computed(() => area.value!.pages.slice(shown.value.length))
const place = 'group flex min-h-16 w-full flex-col items-center justify-center gap-1 px-0.5 py-1.5 text-xs leading-tight font-medium text-muted-foreground focus-visible:outline-none aria-[current]:text-foreground'
const mark = 'grid h-7 w-12 place-items-center rounded-full transition-colors group-focus-visible:ring-3 group-focus-visible:ring-ring/50 group-aria-[current]:bg-secondary group-aria-[current]:text-secondary-foreground'
</script>

<template>
  <nav v-if="area && area.pages.length > 1" class="phone-navigation sticky bottom-0 z-30 shrink-0 border-t bg-background/95 pb-[env(safe-area-inset-bottom)] backdrop-blur-lg md:hidden"
    :aria-label="i18n.t('navPrimary')">
    <ul class="mx-auto flex max-w-lg items-stretch">
      <li v-for="item in shown" :key="item.route" class="min-w-0 flex-1">
        <RouterLink :to="to(item)" :aria-current="isCurrent(item) ? 'page' : undefined" :class="place">
          <span :class="mark"><component :is="item.icon" class="size-5" aria-hidden="true" /></span>
          <span class="line-clamp-2 max-w-full text-center hyphens-auto wrap-break-word">{{ i18n.t(item.label) }}</span>
        </RouterLink>
      </li>
      <li v-if="hidden.length" class="min-w-0 flex-1">
        <button type="button" :class="place" :aria-current="hidden.some(isCurrent) ? 'true' : undefined" aria-haspopup="dialog" :aria-expanded="openMobile" @click="setOpenMobile(true)">
          <span :class="mark"><Ellipsis class="size-5" aria-hidden="true" /></span>{{ i18n.t('navMore') }}
        </button>
      </li>
    </ul>
  </nav>
</template>
