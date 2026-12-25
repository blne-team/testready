<script setup lang="ts">
import { computed, watch } from 'vue'
import { useEventListener } from '@vueuse/core'
import { cn } from 'cn'
import { Separator } from '@/ui/components/separator'
import { Sidebar, SidebarContent, SidebarFooter, SidebarHeader, SidebarRail } from '@/ui/components/sidebar'
import { provideSidebarContext, SIDEBAR_KEYBOARD_SHORTCUT } from '@/ui/components/sidebar/utils'
import { useLayoutBreakpoints } from '@/ui/breakpoints'
import CloseSidebarOnNavigate from './CloseSidebarOnNavigate.vue'
import SidebarToggle from './SidebarToggle.vue'

/**
 * A page beside its navigation: a sidebar below the site header, collapsible to icons on wider screens and a sheet on
 * phones. The shell frames every page with it, and a page with no `sidebar` stands alone, so that a page never starts over
 * when its navigation comes or goes. `header` and `footer` hold what is above and below the links.
 *
 * The sidebar remembers whether the learner left it open while the tab is open; nothing is stored on the device, so this
 * frame provides the sidebar state itself instead of the generated provider, which keeps it in a cookie. `collapsed`
 * folds it to icons while the page needs the room (a board, a question in progress) without changing that choice.
 * `fill` hands the page the full height below the site header with no padding; otherwise the page sits in a padded
 * column under an optional toolbar.
 */
const props = defineProps<{ label: string; collapsed?: boolean; fill?: boolean }>()
const open = ref(!props.collapsed && leftOpen.value)
const openMobile = ref(false)
const { sidebarSheet: isMobile } = useLayoutBreakpoints()
watch(() => props.collapsed, collapsed => { open.value = !collapsed && leftOpen.value })

function setOpen(value: boolean) {
  open.value = value
  leftOpen.value = value
}
function setOpenMobile(value: boolean) {
  openMobile.value = value
}
function toggleSidebar() {
  if (isMobile.value) setOpenMobile(!openMobile.value)
  else setOpen(!open.value)
}
useEventListener('keydown', (event: KeyboardEvent) => {
  if (event.key !== SIDEBAR_KEYBOARD_SHORTCUT || !(event.metaKey || event.ctrlKey)) return
  event.preventDefault()
  toggleSidebar()
})
provideSidebarContext({
  state: computed(() => open.value ? 'expanded' : 'collapsed'), open, setOpen, isMobile, openMobile, setOpenMobile, toggleSidebar,
})
</script>

<script lang="ts">
import { ref } from 'vue'

/** Whether the learner left the area sidebars open, for every area in this tab. */
const leftOpen = ref(true)
</script>

<template>
  <!-- The generated provider's frame, with its sidebar widths as `--sidebar-width` and `--sidebar-width-icon`. -->
  <div data-slot="sidebar-wrapper" :class="cn('group/sidebar-wrapper flex w-full [--sidebar-width:16rem] [--sidebar-width-icon:3rem]',
    fill ? 'min-h-0 flex-1' : 'min-h-[calc(100svh-var(--site-header-height))]')">
    <CloseSidebarOnNavigate />
    <Sidebar v-if="$slots.sidebar" collapsible="icon" class="top-(--site-header-height) h-[calc(100svh-var(--site-header-height))]!">
      <SidebarHeader v-if="$slots.header"><slot name="header" /></SidebarHeader>
      <SidebarContent>
        <nav :aria-label="label"><slot name="sidebar" /></nav>
      </SidebarContent>
      <SidebarFooter v-if="$slots.footer"><slot name="footer" /></SidebarFooter>
      <SidebarRail />
    </Sidebar>
    <!-- The page's main landmark is the shell's; this column is a plain container. -->
    <div data-slot="sidebar-inset" :class="cn('relative flex w-full min-w-0 flex-1 flex-col bg-background', fill && 'min-h-0')">
      <header v-if="$slots.toolbar" class="sticky top-(--site-header-height) z-10 flex h-12 shrink-0 items-center gap-2 border-b bg-background px-4">
        <SidebarToggle class="-ms-1" />
        <!-- A toolbar with nothing in it for this page shows the toggle alone. -->
        <Separator orientation="vertical" class="me-2 data-[orientation=vertical]:h-4 [&:has(+div:empty)]:hidden" />
        <div class="min-w-0 flex-1"><slot name="toolbar" /></div>
      </header>
      <slot v-if="fill" />
      <div v-else class="flex min-w-0 flex-1 flex-col gap-6 p-4 md:p-6">
        <slot />
      </div>
    </div>
    <!-- What stands beside the page and takes room from it. -->
    <slot name="beside" />
  </div>
</template>
