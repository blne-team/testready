<script setup lang="ts">
import { nextTick, ref, watch } from 'vue'
import SheetContent from '@/ui/SheetContent.vue'
import { Sheet, SheetDescription, SheetHeader, SheetTitle } from '@/ui/components/sheet'
import { useI18nStore } from '@/i18n/store'
import { useLayoutBreakpoints } from '@/ui/breakpoints'

/**
 * Where the tutor sits beside what it explains: on wide screens a side panel at the page's inline end, which the page
 * makes room for rather than being covered; on phones and tablets a bottom sheet. The wide panel stays in view as the page scrolls. Opening the panel
 * moves focus to the tutor's heading, unless the page has put it in the tutor already (on its composer), and closing it
 * returns focus where it was.
 */
const open = defineModel<boolean>('open', { required: true })
defineSlots<{ default: () => unknown; tutor?: () => unknown }>()
const i18n = useI18nStore()
const { tutorDock: wide } = useLayoutBreakpoints()
const panel = ref<HTMLElement>()
let trigger: HTMLElement | null = null

watch(open, async shown => {
  if (!wide.value) return
  if (shown) {
    trigger = document.activeElement instanceof HTMLElement ? document.activeElement : null
    await nextTick()
    panel.value?.scrollIntoView({ block: 'nearest' })
    // A page that opened the tutor to ask something has already focused the composer.
    if (!panel.value?.contains(document.activeElement)) panel.value?.querySelector('h2')?.focus({ preventScroll: true })
  } else {
    await nextTick()
    trigger?.focus({ preventScroll: true })
    trigger = null
  }
})
</script>

<template>
  <div class="flex items-start gap-6">
    <div class="flex min-w-0 flex-1 flex-col"><slot /></div>
    <aside v-if="wide && open && $slots.tutor" ref="panel" class="tutor-dock shrink-0 overflow-hidden bg-background sticky top-[calc(var(--site-header-height)+1rem)] h-[min(48rem,calc(100dvh-var(--site-header-height)-2rem))] rounded-xl border shadow-sm">
      <slot name="tutor" />
    </aside>
    <Sheet v-if="!wide && $slots.tutor" v-model:open="open">
      <SheetContent side="bottom" class="h-[90dvh] gap-0 overflow-hidden rounded-t-xl p-0" :show-close-button="false">
        <SheetHeader class="sr-only">
          <SheetTitle>{{ i18n.t('workspaceTutorTitle') }}</SheetTitle>
          <SheetDescription>{{ i18n.t('workspaceTutorConversation') }}</SheetDescription>
        </SheetHeader>
        <slot name="tutor" />
      </SheetContent>
    </Sheet>
  </div>
</template>

<style scoped>
/* The panel's share of the page: a readable column that leaves the page the larger part. */
.tutor-dock { width: clamp(20rem, 36%, 30rem); }
</style>
