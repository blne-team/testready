<script setup lang="ts">
import { computed } from 'vue'
import { Library } from '@lucide/vue'
import { hasPermission, type HostedAccount, type ManagerWorkspace } from '@testready/shared'
import { useI18nStore } from '@/i18n/store'
import { Card } from '@/ui/components/card'
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/ui/components/empty'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/ui/components/table'
import WorkspaceHeading from '@/ui/WorkspaceHeading.vue'
import { audienceSummary } from './collectionAudience'
import CollectionCreateDialog from './CollectionCreateDialog.vue'
import CollectionStatusBadge from './CollectionStatusBadge.vue'
import { useManagerRoute } from './useManagerRoute'

const props = defineProps<{ actor: HostedAccount; workspace: ManagerWorkspace; refresh: (signal: AbortSignal) => Promise<void> }>()
const emit = defineEmits<{ denied: [] }>()
const i18n = useI18nStore()
const { open } = useManagerRoute()
const canCreate = computed(() => hasPermission(props.actor, 'content.write'))
const link = (id: string) => ({ query: { section: 'collections', collection: id } })
</script>

<template>
  <WorkspaceHeading :title="i18n.t('managerCollections')" :description="i18n.t('workspaceCollectionsIntro')">
    <CollectionCreateDialog v-if="canCreate" :actor="actor" :groups="workspace.groups" :refresh="refresh"
      @created="id => open({ collection: id, tab: undefined })" @denied="emit('denied')" />
  </WorkspaceHeading>
  <Card v-if="workspace.collections.length" class="py-0">
    <Table :aria-label="i18n.t('managerCollections')">
      <TableHeader>
        <TableRow>
          <TableHead class="ps-4">{{ i18n.t('managerCollectionTitle') }}</TableHead>
          <TableHead class="max-sm:hidden">{{ i18n.t('collectionAudienceColumn') }}</TableHead>
          <TableHead class="pe-4 text-end">{{ i18n.t('collectionStatusColumn') }}</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        <TableRow v-for="row in workspace.collections" :key="row.id">
          <TableCell class="ps-4 font-medium whitespace-normal">
            <RouterLink :to="link(row.id)" class="underline-offset-4 hover:underline"><bdi>{{ row.title }}</bdi></RouterLink>
            <div class="text-xs font-normal text-muted-foreground sm:hidden">{{ audienceSummary(row, workspace.groups, i18n.t) }}</div>
          </TableCell>
          <TableCell class="whitespace-normal text-muted-foreground max-sm:hidden">{{ audienceSummary(row, workspace.groups, i18n.t) }}</TableCell>
          <TableCell class="pe-4 text-end"><CollectionStatusBadge :status="row.status" /></TableCell>
        </TableRow>
      </TableBody>
    </Table>
  </Card>
  <Empty v-else class="border">
    <EmptyHeader>
      <EmptyMedia variant="icon"><Library aria-hidden="true" /></EmptyMedia>
      <EmptyTitle>{{ i18n.t('collectionEmptyTitle') }}</EmptyTitle>
      <EmptyDescription>{{ i18n.t(canCreate ? 'collectionEmptyCreate' : 'collectionEmptyReadOnly') }}</EmptyDescription>
    </EmptyHeader>
  </Empty>
</template>
