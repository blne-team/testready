<script setup lang="ts">
import { ref, watch } from 'vue'
import { cn } from 'cn'
import { Separator } from '@/ui/components/separator'
import { Sidebar, SidebarContent, SidebarProvider, SidebarRail } from '@/ui/components/sidebar'
import CloseSidebarOnNavigate from './CloseSidebarOnNavigate.vue'
import SidebarToggle from './SidebarToggle.vue'

/**
 * The frame of an area with its own sub-navigation (Learning, Practice, the manager workspace): the area's navigation in
 * a sidebar below the site header, collapsible to icons on wider screens and a sheet on phones, beside the page.
 *
 * The sidebar remembers whether the learner left it open. `collapsed` folds it to icons while the page needs the room
 * (a board, a question in progress) without changing that choice. `fill` hands the page the full height below the site
 * header with no padding; otherwise the page sits in a padded column under an optional toolbar.
 */
const props = defineProps<{ label: string; collapsed?: boolean; fill?: boolean }>()

/** The sidebar component stores its open state in this cookie whenever the learner toggles it. */
const rememberedOpen = () => !document.cookie.split('; ').includes('sidebar_state=false')
const open = ref(!props.collapsed && rememberedOpen())
watch(() => props.collapsed, collapsed => { open.value = !collapsed && rememberedOpen() })
</script>

<template>
  <SidebarProvider v-model:open="open" :class="cn(fill ? 'min-h-0 flex-1' : 'min-h-[calc(100svh-var(--site-header-height))]')">
    <CloseSidebarOnNavigate />
    <Sidebar collapsible="icon" class="top-(--site-header-height) h-[calc(100svh-var(--site-header-height))]!">
      <SidebarContent>
        <nav :aria-label="label"><slot name="sidebar" /></nav>
      </SidebarContent>
      <SidebarRail />
    </Sidebar>
    <!-- The page's main landmark is the shell's; this column is a plain container. -->
    <div data-slot="sidebar-inset" :class="cn('relative flex w-full min-w-0 flex-1 flex-col bg-background', fill && 'min-h-0')">
      <header v-if="$slots.toolbar" class="sticky top-(--site-header-height) z-10 flex h-12 shrink-0 items-center gap-2 border-b bg-background px-4">
        <SidebarToggle class="-ms-1" />
        <Separator orientation="vertical" class="me-2 data-[orientation=vertical]:h-4" />
        <div class="min-w-0 flex-1"><slot name="toolbar" /></div>
      </header>
      <slot v-if="fill" />
      <div v-else class="flex min-w-0 flex-1 flex-col gap-6 p-4 md:p-6">
        <slot />
      </div>
    </div>
  </SidebarProvider>
</template>
