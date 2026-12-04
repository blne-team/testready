<script setup lang="ts">
import { computed } from 'vue'
import { Library } from '@lucide/vue'
import type { HostedAccount, ManagerWorkspace } from '@testready/shared'
import { useI18nStore } from '@/i18n/store'
import { Button } from '@/ui/components/button'
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/ui/components/empty'
import CollectionDetail from './CollectionDetail.vue'
import CollectionList from './CollectionList.vue'
import { useManagerRoute } from './useManagerRoute'

/** The Collections section: the list of collections the staff member can read, or the one selected in the URL. */
const props = defineProps<{ actor: HostedAccount; workspace: ManagerWorkspace; refresh: (signal: AbortSignal) => Promise<void> }>()
const emit = defineEmits<{ denied: [] }>()
const i18n = useI18nStore()
const { param, open } = useManagerRoute()
const selectedId = param('collection')
const selected = computed(() => props.workspace.collections.find(collection => collection.id === selectedId.value))
</script>

<template>
  <CollectionList v-if="!selectedId" :actor="actor" :workspace="workspace" :refresh="refresh" @denied="emit('denied')" />
  <CollectionDetail v-else-if="selected" :key="selected.id" :actor="actor" :workspace="workspace" :collection="selected" :refresh="refresh"
    @denied="emit('denied')" />
  <Empty v-else class="border">
    <EmptyHeader>
      <EmptyMedia variant="icon"><Library aria-hidden="true" /></EmptyMedia>
      <EmptyTitle>{{ i18n.t('collectionUnavailable') }}</EmptyTitle>
      <EmptyDescription>{{ i18n.t('collectionUnavailableHint') }}</EmptyDescription>
    </EmptyHeader>
    <EmptyContent>
      <Button variant="outline" type="button" @click="open({ collection: undefined, tab: undefined, resource: undefined, material: undefined, space: undefined, lesson: undefined })">
        {{ i18n.t('managerCollections') }}
      </Button>
    </EmptyContent>
  </Empty>
</template>
