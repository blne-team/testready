<script setup lang="ts">
import { cn } from 'cn'
import { useI18nStore } from '@/i18n/store'
import { buttonVariants } from '@/ui/components/button'
import type { AreaPage } from './areas'
import { useNavigation } from './useNavigation'

/** An area's pages as links, with the one the person is on marked. */
defineProps<{ pages: readonly AreaPage[]; label: string }>()
const i18n = useI18nStore()
const { isCurrent, to } = useNavigation()
</script>

<template>
  <nav class="flex min-w-0 gap-1 overflow-x-auto" :aria-label="label">
    <RouterLink v-for="page in pages" :key="page.route" :to="to(page)" :aria-current="isCurrent(page) ? 'page' : undefined"
      :class="cn(buttonVariants({ variant: 'ghost', size: 'sm' }), 'shrink-0 text-muted-foreground', isCurrent(page) && 'bg-secondary text-secondary-foreground hover:bg-secondary')">
      <component :is="page.icon" aria-hidden="true" />{{ i18n.t(page.label) }}
    </RouterLink>
  </nav>
</template>
