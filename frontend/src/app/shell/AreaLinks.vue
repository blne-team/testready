<script setup lang="ts">
import { useI18nStore } from '@/i18n/store'
import { SidebarGroup, SidebarGroupContent, SidebarGroupLabel, SidebarMenu, SidebarMenuBadge, SidebarMenuButton, SidebarMenuItem } from '@/ui/components/sidebar'
import type { AreaPage } from './areas'
import { useOrganization } from '../access/organization'
import { useNavigation } from './useNavigation'

/** Every area the person has with its pages, in the sidebar, and the page they are on marked. Someone with one area needs no name for it. */
const i18n = useI18nStore()
const { areas, isCurrent, to } = useNavigation()
const organization = useOrganization()
/** How much waits for the person on a page. */
const waiting = (page: AreaPage) => page.waiting ? organization.current?.[page.waiting] ?? 0 : 0
</script>

<template>
  <SidebarGroup v-for="area in areas" :key="area.id">
    <SidebarGroupLabel v-if="areas.length > 1">{{ i18n.t(area.label) }}</SidebarGroupLabel>
    <SidebarGroupContent>
      <SidebarMenu>
        <SidebarMenuItem v-for="page in area.pages" :key="page.route">
          <SidebarMenuButton as-child :is-active="isCurrent(page)" :tooltip="i18n.t(page.label)" class="pointer-coarse:h-11">
            <RouterLink :to="to(page)" :aria-current="isCurrent(page) ? 'page' : undefined"><component :is="page.icon" aria-hidden="true" /><span>{{ i18n.t(page.label) }}</span></RouterLink>
          </SidebarMenuButton>
          <SidebarMenuBadge v-if="waiting(page)"><span aria-hidden="true">{{ i18n.n(waiting(page)) }}</span><span class="sr-only">{{ i18n.t('navWaiting', waiting(page)) }}</span></SidebarMenuBadge>
        </SidebarMenuItem>
      </SidebarMenu>
    </SidebarGroupContent>
  </SidebarGroup>
</template>
