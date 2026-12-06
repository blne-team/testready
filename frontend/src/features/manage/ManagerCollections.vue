<script setup lang="ts">
import { computed } from 'vue'
import type { HostedAccount, ManagedCollection, ManagerWorkspace } from '@testready/shared'
import { useI18nStore } from '@/i18n/store'
import { Button } from '@/ui/components/button'
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/ui/components/empty'
import CollectionDetail from './CollectionDetail.vue'
import CollectionList from './CollectionList.vue'
import { useRoute } from 'vue-router'
import { domainIcons as domain } from '@/ui/domainIcons'

/** The Collections section: the list of collections the staff member can read, or the one selected in the URL. */
const props = defineProps<{ actor: HostedAccount; workspace: ManagerWorkspace; refresh: (signal: AbortSignal) => Promise<void> }>()
const emit = defineEmits<{ change: [collection: ManagedCollection] }>()
const i18n = useI18nStore()
const route = useRoute()
const selectedId = computed(() => route.params.id)
const selected = computed(() => props.workspace.collections.find(collection => collection.id === selectedId.value))
</script>

<template>
  <CollectionList v-if="!selectedId" :actor="actor" :workspace="workspace" @change="collection => emit('change', collection)" />
  <CollectionDetail v-else-if="selected" :key="selected.id" :actor="actor" :workspace="workspace" :collection="selected" :refresh="refresh"
    @change="collection => emit('change', collection)" />
  <Empty v-else class="border">
    <EmptyHeader>
      <EmptyMedia variant="icon"><domain.collection aria-hidden="true" /></EmptyMedia>
      <EmptyTitle>{{ i18n.t('collectionUnavailable') }}</EmptyTitle>
      <EmptyDescription>{{ i18n.t('collectionUnavailableHint') }}</EmptyDescription>
    </EmptyHeader>
    <EmptyContent>
      <Button variant="outline" as-child>
        <RouterLink :to="{ name: 'manager', query: { section: 'collections' } }">{{ i18n.t('managerCollections') }}</RouterLink>
      </Button>
    </EmptyContent>
  </Empty>
</template>
