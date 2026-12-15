<script setup lang="ts">
import { computed } from 'vue'
import { useRoute } from 'vue-router'
import { useI18nStore } from '@/i18n/store'
import { Breadcrumb, BreadcrumbItem, BreadcrumbList, BreadcrumbPage, BreadcrumbSeparator } from '@/ui/components/breadcrumb'
import { Item, ItemContent, ItemGroup, ItemMedia, ItemTitle } from '@/ui/components/item'
import {
  SidebarGroup, SidebarGroupContent, SidebarGroupLabel, SidebarMenu, SidebarMenuButton, SidebarMenuItem,
} from '@/ui/components/sidebar'
import ManagerSubmenu from './ManagerSubmenu.vue'
import PageHeader from '@/ui/PageHeader.vue'
import AreaLayout from './AreaLayout.vue'
import { visibleManagerGroups } from './navigation'
import { useSignedInAccount } from './signedInAccount'

/**
 * The manager workspace's frame: its sections grouped in the sidebar, the open section in the breadcrumb, and the
 * section's page. The shell's gate has admitted the account; each section's route admits only the staff it serves.
 * The workspace's own address normally leads to the first section; when it does not (an account that just signed in
 * here), the frame lists the sections instead.
 */
const route = useRoute()
const i18n = useI18nStore()
const account = useSignedInAccount()
const groups = computed(() => visibleManagerGroups(account.value))
const location = computed(() => {
  for (const group of groups.value) {
    const section = group.sections.find(entry => entry.id === route.meta.section)
    if (section) {
      const panel = 'panels' in section ? section.panels.find(item => item.name === route.name) ?? section.panels[0] : undefined
      return { group, section, panel }
    }
  }
  return undefined
})
</script>

<template>
  <AreaLayout :label="i18n.t('managerTitle')">
    <template #sidebar>
      <SidebarGroup v-for="group in groups" :key="group.id">
        <SidebarGroupLabel>{{ i18n.t(group.label) }}</SidebarGroupLabel>
        <SidebarGroupContent>
          <SidebarMenu>
            <SidebarMenuItem v-for="section in group.sections" :key="section.id">
              <ManagerSubmenu v-if="'panels' in section" :section="section" :active="location?.panel?.name" />
              <SidebarMenuButton v-else as-child :is-active="section.id === location?.section.id" :tooltip="i18n.t(section.label)">
                <RouterLink :to="{ name: section.route }" :aria-current="section.id === location?.section.id ? 'page' : undefined">
                  <component :is="section.icon" aria-hidden="true" />
                  <span>{{ i18n.t(section.label) }}</span>
                </RouterLink>
              </SidebarMenuButton>
            </SidebarMenuItem>
          </SidebarMenu>
        </SidebarGroupContent>
      </SidebarGroup>
    </template>
    <template #toolbar>
      <Breadcrumb v-if="location">
        <BreadcrumbList class="flex-nowrap">
          <BreadcrumbItem class="shrink-0" :class="{ 'hidden sm:inline-flex': location.panel }">{{ i18n.t(location.group.label) }}</BreadcrumbItem>
          <BreadcrumbSeparator class="rtl:rotate-180" :class="{ 'hidden sm:block': location.panel }" />
          <template v-if="location.panel">
            <BreadcrumbItem>{{ i18n.t(location.section.label) }}</BreadcrumbItem>
            <BreadcrumbSeparator class="rtl:rotate-180" />
          </template>
          <BreadcrumbItem class="min-w-0"><BreadcrumbPage class="truncate">{{ i18n.t(location.panel?.label ?? location.section.label) }}</BreadcrumbPage></BreadcrumbItem>
        </BreadcrumbList>
      </Breadcrumb>
    </template>

    <RouterView v-if="route.meta.section" />
    <template v-else>
      <PageHeader :title="i18n.t('managerTitle')" />
      <section v-for="group in groups" :key="group.id" class="grid gap-2">
        <h2 class="text-sm font-medium text-muted-foreground">{{ i18n.t(group.label) }}</h2>
        <ItemGroup class="grid gap-2 sm:grid-cols-2">
          <Item v-for="section in group.sections" :key="section.id" variant="outline" as-child>
            <RouterLink :to="{ name: section.route }">
              <ItemMedia variant="icon"><component :is="section.icon" aria-hidden="true" /></ItemMedia>
              <ItemContent><ItemTitle>{{ i18n.t(section.label) }}</ItemTitle></ItemContent>
            </RouterLink>
          </Item>
        </ItemGroup>
      </section>
    </template>
  </AreaLayout>
</template>
