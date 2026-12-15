<script setup lang="ts">
import { ref, watch } from 'vue'
import { ChevronRight } from '@lucide/vue'
import { useI18nStore } from '@/i18n/store'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/ui/components/collapsible'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/ui/components/dropdown-menu'
import { SidebarMenuButton, SidebarMenuSub, SidebarMenuSubButton, SidebarMenuSubItem, useSidebar } from '@/ui/components/sidebar'
import type { ManagerSection } from './navigation'

const props = defineProps<{
  section: Extract<ManagerSection, { panels: unknown }>
  active?: string
}>()
const { isMobile, state } = useSidebar()
const i18n = useI18nStore()
const expanded = ref(!!props.active)
watch(() => props.active, active => { if (active) expanded.value = true })
</script>

<template>
  <DropdownMenu v-if="!isMobile && state === 'collapsed'">
    <DropdownMenuTrigger as-child>
      <SidebarMenuButton :is-active="!!active" :aria-label="i18n.t(section.label)" :tooltip="i18n.t(section.label)">
        <component :is="section.icon" aria-hidden="true" />
      </SidebarMenuButton>
    </DropdownMenuTrigger>
    <DropdownMenuContent side="right" align="start">
      <DropdownMenuItem v-for="panel in section.panels" :key="panel.name" as-child>
        <RouterLink :to="{ name: panel.name }" :aria-current="active === panel.name ? 'page' : undefined">{{ i18n.t(panel.label) }}</RouterLink>
      </DropdownMenuItem>
    </DropdownMenuContent>
  </DropdownMenu>
  <Collapsible v-else v-model:open="expanded">
    <CollapsibleTrigger as-child>
      <SidebarMenuButton :is-active="!!active && !expanded">
        <component :is="section.icon" aria-hidden="true" />
        <span>{{ i18n.t(section.label) }}</span>
        <ChevronRight class="ms-auto" :class="expanded ? 'rotate-90' : 'rtl:rotate-180'" aria-hidden="true" />
      </SidebarMenuButton>
    </CollapsibleTrigger>
    <CollapsibleContent>
      <SidebarMenuSub class="me-0 pe-0">
        <SidebarMenuSubItem v-for="panel in section.panels" :key="panel.name">
          <SidebarMenuSubButton as-child :is-active="active === panel.name" class="h-auto min-h-8 py-1 data-[active=true]:font-medium">
            <RouterLink :to="{ name: panel.name }" :aria-current="active === panel.name ? 'page' : undefined">{{ i18n.t(panel.label) }}</RouterLink>
          </SidebarMenuSubButton>
        </SidebarMenuSubItem>
      </SidebarMenuSub>
    </CollapsibleContent>
  </Collapsible>
</template>
