<script setup lang="ts">
import { useI18nStore } from '@/i18n/store'
import { SidebarGroup, SidebarGroupContent, SidebarGroupLabel, SidebarMenu, SidebarMenuButton, SidebarMenuItem } from '@/ui/components/sidebar'
import { useNavigation } from './useNavigation'

/** Every area the person has with its pages, in the sidebar, and the page they are on marked. Someone with one area needs no name for it. */
const i18n = useI18nStore()
const { areas, isCurrent, to } = useNavigation()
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
        </SidebarMenuItem>
      </SidebarMenu>
    </SidebarGroupContent>
  </SidebarGroup>
</template>
