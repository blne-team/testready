<script setup lang="ts">
import { useSignedInAccount } from '@/app/signedInAccount'
import { Camera, ChevronRight, TextCursorInput } from '@lucide/vue'
import { hasPermission } from '@testready/shared'
import { useI18nStore } from '@/i18n/store'
import { Item, ItemActions, ItemContent, ItemDescription, ItemMedia, ItemTitle } from '@/ui/components/item'
import PageHeader from '@/ui/PageHeader.vue'

const account = useSignedInAccount()
const i18n = useI18nStore()
const modes = [
  { name: 'search-text', title: 'searchModeText', description: hasPermission(account.value, 'search.explain') ? 'workspaceSearchIntro' : 'workspaceSearchOnlyIntro', icon: TextCursorInput },
  { name: 'search-photo', title: 'searchModePhoto', description: 'searchModePhotoDesc', icon: Camera },
] as const
</script>

<template>
  <div class="space-y-6">
    <PageHeader :title="i18n.t('searchTitle')" :description="i18n.t('searchSubtitle')" />
    <ul class="grid gap-3 sm:grid-cols-2">
      <li v-for="mode in modes" :key="mode.name" class="flex">
        <Item variant="outline" class="flex-1 flex-nowrap bg-card" as-child>
          <RouterLink :to="{ name: mode.name }">
            <ItemMedia variant="icon" class="size-10 rounded-lg border-0 bg-secondary text-secondary-foreground"><component :is="mode.icon" aria-hidden="true" /></ItemMedia>
            <ItemContent>
              <ItemTitle class="text-base">{{ i18n.t(mode.title) }}</ItemTitle>
              <ItemDescription class="line-clamp-none">{{ i18n.t(mode.description) }}</ItemDescription>
            </ItemContent>
            <ItemActions><ChevronRight class="size-4 text-muted-foreground rtl:rotate-180" aria-hidden="true" /></ItemActions>
          </RouterLink>
        </Item>
      </li>
    </ul>
  </div>
</template>
