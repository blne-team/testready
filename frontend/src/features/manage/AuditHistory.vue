<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { ScrollText } from '@lucide/vue'
import type { AuditEvent } from '@testready/shared'
import { useManagerTask } from '@/app/useManagerTask'
import { useI18nStore } from '@/i18n/store'
import { Button } from '@/ui/components/button'
import { Card } from '@/ui/components/card'
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/ui/components/empty'
import { Skeleton } from '@/ui/components/skeleton'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/ui/components/table'
import WorkspaceHeading from '@/ui/WorkspaceHeading.vue'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import { manager } from './api'

/** The most recent staff changes the actor may read, newest first. */
const emit = defineEmits<{ denied: [] }>()
const i18n = useI18nStore()
const { busy, message, run } = useManagerTask(() => emit('denied'))
const events = ref<AuditEvent[]>()

function load() {
  return run(async signal => {
    const result = await manager(signal).audit()
    if (!signal.aborted) events.value = result.events
  })
}
onMounted(load)

const actionLabel = (action: string) => action.replace('.', ' · ').replaceAll('_', ' ')
const time = (value: number) => new Date(value).toLocaleString(i18n.locale, { dateStyle: 'medium', timeStyle: 'short' })
</script>

<template>
  <WorkspaceHeading :title="i18n.t('managerAudit')" :description="i18n.t('workspaceAuditIntro')" />
  <WorkspaceNotice v-if="message" tone="error" :text="i18n.t(message)">
    <Button variant="outline" size="sm" type="button" :disabled="busy" @click="load">{{ i18n.t('savedRetry') }}</Button>
  </WorkspaceNotice>
  <div v-else-if="!events" class="grid gap-2" role="status" :aria-label="i18n.t('managerLoading')">
    <Skeleton v-for="index in 5" :key="index" class="h-12 w-full" />
  </div>
  <Empty v-else-if="!events.length" class="border">
    <EmptyHeader>
      <EmptyMedia variant="icon"><ScrollText aria-hidden="true" /></EmptyMedia>
      <EmptyTitle>{{ i18n.t('managerNoEventsTitle') }}</EmptyTitle>
      <EmptyDescription>{{ i18n.t('managerNoEvents') }}</EmptyDescription>
    </EmptyHeader>
  </Empty>
  <Card v-else class="py-0">
    <Table :aria-label="i18n.t('managerAudit')">
      <TableHeader>
        <TableRow>
          <TableHead class="ps-4">{{ i18n.t('managerAuditWhen') }}</TableHead>
          <TableHead>{{ i18n.t('managerAuditChange') }}</TableHead>
          <TableHead class="pe-4">{{ i18n.t('managerAuditBy') }}</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        <TableRow v-for="event in events" :key="event.id" class="align-top">
          <TableCell class="ps-4 text-muted-foreground tabular-nums">
            <time :datetime="new Date(event.createdAt).toISOString()">{{ time(event.createdAt) }}</time>
          </TableCell>
          <TableCell class="min-w-64 whitespace-normal">
            <div class="font-medium first-letter:uppercase">{{ actionLabel(event.action) }}</div>
            <div class="font-mono text-xs break-all text-muted-foreground">{{ event.targetId }}</div>
            <div v-if="event.detail" class="text-xs break-all text-muted-foreground">{{ event.detail }}</div>
          </TableCell>
          <TableCell class="pe-4 whitespace-normal break-all"><bdi>{{ event.actorEmail ?? event.actorId }}</bdi></TableCell>
        </TableRow>
      </TableBody>
    </Table>
  </Card>
</template>
