<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { ScrollText } from '@lucide/vue'
import type { AuditEvent, ManagerWorkspace } from '@testready/shared'
import { useRequestTask } from '@/app/useRequestTask'
import { useI18nStore } from '@/i18n/store'
import { Badge } from '@/ui/components/badge'
import { Button } from '@/ui/components/button'
import { Card } from '@/ui/components/card'
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/ui/components/empty'
import { Skeleton } from '@/ui/components/skeleton'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/ui/components/table'
import PageHeader from '@/ui/PageHeader.vue'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import { manager } from './api'
import { auditEntries } from './auditEvents'

/** The most recent staff changes the actor may read, newest first, named with the workspace's groups and collections. */
const props = defineProps<{ workspace: ManagerWorkspace }>()
const i18n = useI18nStore()
const { busy, message, run } = useRequestTask()
const events = ref<AuditEvent[]>()
const entries = computed(() => events.value && auditEntries(events.value, props.workspace, i18n.t))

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
  <PageHeader :title="i18n.t('managerAudit')" :description="i18n.t('workspaceAuditIntro')" />
  <WorkspaceNotice v-if="message" tone="error" :text="i18n.t(message)">
    <Button variant="outline" size="sm" type="button" :disabled="busy" @click="load">{{ i18n.t('savedRetry') }}</Button>
  </WorkspaceNotice>
  <div v-else-if="!entries" class="grid gap-2" role="status" :aria-label="i18n.t('managerLoading')">
    <Skeleton v-for="index in 5" :key="index" class="h-12 w-full" />
  </div>
  <Empty v-else-if="!entries.length" class="border">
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
        <TableRow v-for="{ event, target, details } in entries" :key="event.id" class="align-top">
          <TableCell class="ps-4 text-muted-foreground tabular-nums">
            <time :datetime="new Date(event.createdAt).toISOString()">{{ time(event.createdAt) }}</time>
          </TableCell>
          <TableCell class="min-w-64 whitespace-normal">
            <div class="font-medium first-letter:uppercase">{{ actionLabel(event.action) }}</div>
            <bdi v-if="target" class="block wrap-break-word">{{ target }}</bdi>
            <div v-else class="font-mono text-xs break-all text-muted-foreground">{{ event.targetId }}</div>
            <dl v-if="details.length" class="mt-2 grid gap-1 text-xs">
              <div v-for="(detail, index) in details" :key="index" class="flex flex-wrap items-baseline gap-1">
                <dt v-if="detail.label" class="text-muted-foreground">{{ detail.label }}:</dt>
                <dd class="flex min-w-0 flex-wrap gap-1">
                  <Badge v-for="(value, position) in detail.values" :key="position" variant="outline" class="max-w-full font-normal whitespace-normal wrap-break-word">
                    <bdi>{{ value }}</bdi>
                  </Badge>
                </dd>
              </div>
            </dl>
          </TableCell>
          <TableCell class="pe-4 whitespace-normal break-all"><bdi>{{ event.actorEmail ?? event.actorId }}</bdi>
            <p v-if="event.agentName" class="mt-1 text-sm text-muted-foreground">{{ i18n.t('auditViaAgent', { name: event.agentName }) }}</p>
          </TableCell>
        </TableRow>
      </TableBody>
    </Table>
  </Card>
</template>
