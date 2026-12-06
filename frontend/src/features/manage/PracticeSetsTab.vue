<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useRoute } from 'vue-router'
import { toast } from 'vue-sonner'
import { Plus } from '@lucide/vue'
import type { ResourceSummary } from '@testready/shared'
import { canOpenLearningPage, generatePage } from '@/app/navigation'
import { useSignedInAccount } from '@/app/signedInAccount'
import { useRequestTask } from '@/app/useRequestTask'
import { useI18nStore } from '@/i18n/store'
import { Button } from '@/ui/components/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/ui/components/card'
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/ui/components/empty'
import { Skeleton } from '@/ui/components/skeleton'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/ui/components/table'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import { manager } from './api'
import PracticeSetEditor from './PracticeSetEditor.vue'
import PracticeSetImportDialog from './PracticeSetImportDialog.vue'
import PublicationBadge from '@/ui/PublicationBadge.vue'
import { useManagerRoute } from './useManagerRoute'
import { withSavedRow } from './savedRow'
import { domainIcons as domain } from '@/ui/domainIcons'

/** A collection's practice sets, or the set selected in the URL (`resource`). */
const props = defineProps<{ collectionId: string; canWrite: boolean; canPublish: boolean }>()
const emit = defineEmits<{ published: [] }>()
const i18n = useI18nStore()
const route = useRoute()
const { param, open } = useManagerRoute()
const selected = param('resource')
const { busy, message, run } = useRequestTask()
const resources = ref<ResourceSummary[]>()
const account = useSignedInAccount()
/** Generate saves questions into practice sets, so the empty state points to it when the account can open it. */
const canGenerate = computed(() => canOpenLearningPage(account.value, generatePage))
/** A set created in this view keeps its editor mounted when the URL changes from `new` to the saved id. */
const created = ref('')

function load() {
  return run(async signal => {
    const result = await manager(signal).resources(props.collectionId)
    if (!signal.aborted) resources.value = result.resources
  }, 'requestLoadFailed')
}
onMounted(load)

function saved(resource: ResourceSummary) {
  if (selected.value === 'new') created.value = resource.id
  if (resources.value) resources.value = withSavedRow(resources.value, resource, i18n.locale)
}

function published(resource: ResourceSummary) {
  saved(resource)
  emit('published')
}

function onImported(id: string) {
  toast.success(i18n.t('practiceSetSaved'))
  void open({ resource: id })
  void load()
}

const link = (id: string) => ({ query: { ...route.query, resource: id } })
</script>

<template>
  <PracticeSetEditor v-if="selected && (selected !== 'new' || canWrite)" :key="selected === created ? 'new' : selected" :collection-id="collectionId"
    :resource-id="selected" :can-write="canWrite" :can-publish="canPublish" @saved="saved" @published="published" />
  <Card v-else>
    <CardHeader>
      <CardTitle>{{ i18n.t('managerResources') }}</CardTitle>
      <CardDescription>{{ i18n.t('practiceSetsHint') }}</CardDescription>
      <div v-if="canWrite" class="flex flex-wrap gap-2 pt-1">
        <Button as-child><RouterLink :to="link('new')"><Plus aria-hidden="true" />{{ i18n.t('managerNewResource') }}</RouterLink></Button>
        <PracticeSetImportDialog :collection-id="collectionId" @imported="onImported" />
      </div>
    </CardHeader>
    <CardContent>
      <WorkspaceNotice v-if="message" tone="error" :text="i18n.t(message)">
        <Button variant="outline" size="sm" type="button" :disabled="busy" @click="load()">{{ i18n.t('savedRetry') }}</Button>
      </WorkspaceNotice>
      <div v-else-if="!resources" class="grid gap-2" role="status" :aria-label="i18n.t('managerLoading')">
        <Skeleton v-for="n in 3" :key="n" class="h-10 w-full" />
      </div>
      <Table v-else-if="resources.length" :aria-label="i18n.t('managerResources')">
        <TableHeader>
          <TableRow>
            <TableHead>{{ i18n.t('managerResourceTitle') }}</TableHead>
            <TableHead class="text-end">{{ i18n.t('collectionStatusColumn') }}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          <TableRow v-for="row in resources" :key="row.id">
            <TableCell class="font-medium whitespace-normal">
              <RouterLink :to="link(row.id)" class="underline-offset-4 hover:underline"><bdi>{{ row.title }}</bdi></RouterLink>
            </TableCell>
            <TableCell class="text-end"><PublicationBadge :revision="row.revision" :published-revision="row.publishedRevision" /></TableCell>
          </TableRow>
        </TableBody>
      </Table>
      <Empty v-else>
        <EmptyHeader>
          <EmptyMedia variant="icon"><domain.practiceSet aria-hidden="true" /></EmptyMedia>
          <EmptyTitle>{{ i18n.t('practiceSetsEmpty') }}</EmptyTitle>
          <EmptyDescription>{{ i18n.t(!canWrite ? 'practiceSetsEmptyReadOnly' : canGenerate ? 'practiceSetsEmptyCreate' : 'practiceSetsEmptyCreateOnly') }}</EmptyDescription>
        </EmptyHeader>
      </Empty>
    </CardContent>
  </Card>
</template>
