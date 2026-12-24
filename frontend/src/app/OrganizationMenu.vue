<script setup lang="ts">
import { Check, ChevronsUpDown } from '@lucide/vue'
import { useI18nStore } from '@/i18n/store'
import { Button } from '@/ui/components/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from '@/ui/components/dropdown-menu'
import { SidebarMenuButton } from '@/ui/components/sidebar'
import { useOrganization } from './organization'
import { product } from './product'
import { useSession } from './session'

/** Where the person is: the open organization, which also changes to another of theirs. Outside one, the product. It heads the `sidebar`, or the header. */
defineProps<{ sidebar?: boolean }>()
const i18n = useI18nStore()
const session = useSession()
const organization = useOrganization()
</script>

<template>
  <DropdownMenu v-if="organization.current && session.memberships.length > 1">
    <DropdownMenuTrigger as-child>
      <component :is="sidebar ? SidebarMenuButton : Button" v-bind="sidebar ? { size: 'lg' } : { variant: 'outline', class: 'h-10 min-w-0 shrink gap-2 ps-1.5 pointer-coarse:h-11' }">
        <img :src="product.logo" alt="" class="size-8 shrink-0 rounded-md" width="32" height="32" />
        <bdi class="min-w-0 flex-1 truncate text-start font-semibold">{{ organization.current.organization.name }}</bdi>
        <ChevronsUpDown class="text-muted-foreground" aria-hidden="true" />
      </component>
    </DropdownMenuTrigger>
    <DropdownMenuContent align="start" class="min-w-56">
      <DropdownMenuLabel>{{ i18n.t('organizationsYours') }}</DropdownMenuLabel>
      <DropdownMenuItem v-for="{ organization: { id, slug, name } } in session.memberships" :key="id" as-child>
        <RouterLink :to="{ name: 'home', params: { organization: slug } }">
          <bdi class="min-w-0 flex-1 truncate">{{ name }}</bdi>
          <Check v-if="id === organization.current.organization.id" aria-hidden="true" />
        </RouterLink>
      </DropdownMenuItem>
    </DropdownMenuContent>
  </DropdownMenu>
  <SidebarMenuButton v-else-if="sidebar && organization.current" as-child size="lg">
    <RouterLink :to="{ name: 'home', params: { organization: organization.current.organization.slug } }">
      <img :src="product.logo" alt="" class="size-8 shrink-0 rounded-md" width="32" height="32" /><bdi class="min-w-0 flex-1 truncate font-semibold">{{ organization.current.organization.name }}</bdi>
    </RouterLink>
  </SidebarMenuButton>
  <RouterLink v-else :to="organization.current ? { name: 'home', params: { organization: organization.current.organization.slug } } : { name: 'start' }"
    class="flex min-w-0 items-center gap-2.5 rounded-md font-semibold tracking-tight focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none">
    <img :src="product.logo" alt="" class="size-9 shrink-0 rounded-lg" width="36" height="36" />
    <bdi class="max-w-48 truncate">{{ organization.current?.organization.name ?? i18n.t('appName') }}</bdi>
  </RouterLink>
</template>
