<script setup lang="ts">
import { computed, type Component } from 'vue'
import type { RouteLocationRaw } from 'vue-router'
import type { MessageKey } from '@/i18n/messages'
import { useI18nStore } from '@/i18n/store'
import { Breadcrumb, BreadcrumbItem, BreadcrumbList, BreadcrumbPage, BreadcrumbSeparator } from '@/ui/components/breadcrumb'
import { Separator } from '@/ui/components/separator'
import CloseSidebarOnNavigate from './CloseSidebarOnNavigate.vue'
import {
  Sidebar, SidebarContent, SidebarGroup, SidebarGroupContent, SidebarGroupLabel, SidebarInset, SidebarMenu, SidebarMenuButton,
  SidebarMenuItem, SidebarProvider, SidebarRail, SidebarTrigger,
} from '@/ui/components/sidebar'

interface DashboardSection { id: string; label: MessageKey; icon: Component; to: RouteLocationRaw }
interface DashboardGroup { id: string; label: MessageKey; sections: readonly DashboardSection[] }

/**
 * The staff workspace frame: grouped navigation in a sidebar below the site header (collapsible to icons on desktop,
 * a sheet on phones) and a toolbar with the current location above the page.
 */
const props = defineProps<{ title: MessageKey; groups: readonly DashboardGroup[]; current?: string }>()
const i18n = useI18nStore()
const location = computed(() => {
  for (const group of props.groups) {
    const section = group.sections.find(entry => entry.id === props.current)
    if (section) return { group, section }
  }
  return undefined
})
</script>

<template>
  <SidebarProvider class="min-h-[calc(100svh-var(--site-header-height))]">
    <CloseSidebarOnNavigate />
    <Sidebar collapsible="icon" class="top-(--site-header-height) h-[calc(100svh-var(--site-header-height))]!">
      <SidebarContent>
        <nav :aria-label="i18n.t(title)">
          <SidebarGroup v-for="group in groups" :key="group.id">
            <SidebarGroupLabel>{{ i18n.t(group.label) }}</SidebarGroupLabel>
            <SidebarGroupContent>
              <SidebarMenu>
                <SidebarMenuItem v-for="section in group.sections" :key="section.id">
                  <SidebarMenuButton as-child :is-active="section.id === current" :tooltip="i18n.t(section.label)">
                    <RouterLink :to="section.to" :aria-current="section.id === current ? 'page' : undefined">
                      <component :is="section.icon" aria-hidden="true" />
                      <span>{{ i18n.t(section.label) }}</span>
                    </RouterLink>
                  </SidebarMenuButton>
                </SidebarMenuItem>
              </SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>
        </nav>
      </SidebarContent>
      <SidebarRail />
    </Sidebar>
    <SidebarInset>
      <header class="sticky top-(--site-header-height) z-10 flex h-12 shrink-0 items-center gap-2 border-b bg-background px-4">
        <SidebarTrigger class="-ms-1" />
        <Separator orientation="vertical" class="me-2 data-[orientation=vertical]:h-4" />
        <Breadcrumb v-if="location">
          <BreadcrumbList>
            <BreadcrumbItem>{{ i18n.t(location.group.label) }}</BreadcrumbItem>
            <BreadcrumbSeparator />
            <BreadcrumbItem><BreadcrumbPage>{{ i18n.t(location.section.label) }}</BreadcrumbPage></BreadcrumbItem>
          </BreadcrumbList>
        </Breadcrumb>
      </header>
      <div class="flex min-w-0 flex-1 flex-col gap-6 p-4 md:p-6">
        <slot />
      </div>
    </SidebarInset>
  </SidebarProvider>
</template>
