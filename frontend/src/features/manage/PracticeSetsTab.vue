<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { useRoute } from 'vue-router'
import { ListChecks, Plus } from '@lucide/vue'
import { findLocale, type ResourceSummary } from '@testready/shared'
import { useRequestTask } from '@/app/useRequestTask'
import { useI18nStore } from '@/i18n/store'
import { Button } from '@/ui/components/button'
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '@/ui/components/card'
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/ui/components/empty'
import { Skeleton } from '@/ui/components/skeleton'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/ui/components/table'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import { manager } from './api'
import PracticeSetEditor from './PracticeSetEditor.vue'
import PublicationBadge from './PublicationBadge.vue'
import { useManagerRoute } from './useManagerRoute'

/** A collection's practice sets, or the set selected in the URL (`resource`). */
const props = defineProps<{ collectionId: string; canWrite: boolean; canPublish: boolean }>()
const emit = defineEmits<{ denied: []; published: [] }>()
const i18n = useI18nStore()
const route = useRoute()
const { param } = useManagerRoute()
const selected = param('resource')
const { busy, message, run } = useRequestTask(() => emit('denied'))
const resources = ref<ResourceSummary[]>()
/** A set created in this view keeps its editor mounted when the URL changes from `new` to the saved id. */
const created = ref('')

async function load(signal: AbortSignal) {
  const result = await manager(signal).resources(props.collectionId)
  if (!signal.aborted) resources.value = result.resources
}
onMounted(() => void run(load))

const link = (id: string) => ({ query: { ...route.query, resource: id } })
</script>

<template>
  <PracticeSetEditor v-if="selected && (selected !== 'new' || canWrite)" :key="selected === created ? 'new' : selected" :collection-id="collectionId"
    :resource-id="selected" :can-write="canWrite" :can-publish="canPublish" @saved="id => { if (selected === 'new') created = id; run(load) }" @published="run(load); emit('published')"
    @denied="emit('denied')" />
  <Card v-else>
    <CardHeader>
      <CardTitle>{{ i18n.t('managerResources') }}</CardTitle>
      <CardDescription class="max-sm:col-span-2">{{ i18n.t('practiceSetsHint') }}</CardDescription>
      <CardAction v-if="canWrite" class="max-sm:col-start-1 max-sm:row-span-1 max-sm:row-start-3 max-sm:justify-self-start max-sm:pt-2">
        <Button as-child><RouterLink :to="link('new')"><Plus aria-hidden="true" />{{ i18n.t('managerNewResource') }}</RouterLink></Button>
      </CardAction>
    </CardHeader>
    <CardContent>
      <WorkspaceNotice v-if="message" tone="error" :text="i18n.t(message)">
        <Button variant="outline" size="sm" type="button" :disabled="busy" @click="run(load)">{{ i18n.t('savedRetry') }}</Button>
      </WorkspaceNotice>
      <div v-else-if="!resources" class="grid gap-2" role="status" :aria-label="i18n.t('managerLoading')">
        <Skeleton v-for="n in 3" :key="n" class="h-10 w-full" />
      </div>
      <Table v-else-if="resources.length" :aria-label="i18n.t('managerResources')">
        <TableHeader>
          <TableRow>
            <TableHead>{{ i18n.t('managerResourceTitle') }}</TableHead>
            <TableHead class="max-sm:hidden">{{ i18n.t('settingsLanguage') }}</TableHead>
            <TableHead class="text-end">{{ i18n.t('collectionStatusColumn') }}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          <TableRow v-for="row in resources" :key="row.id">
            <TableCell class="font-medium whitespace-normal">
              <RouterLink :to="link(row.id)" class="underline-offset-4 hover:underline"><bdi>{{ row.title }}</bdi></RouterLink>
            </TableCell>
            <TableCell class="text-muted-foreground max-sm:hidden">{{ findLocale(row.locale)?.nativeName ?? row.locale }}</TableCell>
            <TableCell class="text-end"><PublicationBadge :revision="row.revision" :published-revision="row.publishedRevision" /></TableCell>
          </TableRow>
        </TableBody>
      </Table>
      <Empty v-else>
        <EmptyHeader>
          <EmptyMedia variant="icon"><ListChecks aria-hidden="true" /></EmptyMedia>
          <EmptyTitle>{{ i18n.t('practiceSetsEmpty') }}</EmptyTitle>
          <EmptyDescription>{{ i18n.t(canWrite ? 'practiceSetsEmptyCreate' : 'practiceSetsEmptyReadOnly') }}</EmptyDescription>
        </EmptyHeader>
      </Empty>
    </CardContent>
  </Card>
</template>
