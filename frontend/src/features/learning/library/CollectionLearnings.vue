<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { Plus } from '@lucide/vue'
import { editorRoute } from '../routes'
import { contentApi } from '@/app/contentApi'
import { usePagedList } from '@/app/paging'
import { useI18nStore } from '@/i18n/store'
import NewLearningDialog from './NewLearningDialog.vue'
import PublicationBadge from '@/ui/PublicationBadge.vue'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import { Button } from '@/ui/components/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/ui/components/card'
import { Empty, EmptyHeader, EmptyMedia, EmptyTitle } from '@/ui/components/empty'
import { Skeleton } from '@/ui/components/skeleton'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/ui/components/table'
import { domainIcons as domain } from '@/ui/domainIcons'

const props = defineProps<{ collection: { id: string; title: string }; canWrite: boolean }>()
const i18n = useI18nStore()
const creating = ref(false)
const { rows: learnings, cursor, task: { busy, message }, load, more, retry } =
  usePagedList('learnings', (from, signal) => contentApi.collectionLearnings(props.collection.id, from, signal))
onMounted(load)
</script>

<template>
  <Card>
    <CardHeader>
      <CardTitle>{{ i18n.t('learningPlural') }}</CardTitle>
      <CardDescription>{{ i18n.t('collectionLearningsHint') }}</CardDescription>
      <div v-if="canWrite" class="pt-1">
        <Button @click="creating = true"><Plus aria-hidden="true" />{{ i18n.t('learningNew') }}</Button>
      </div>
    </CardHeader>
    <CardContent>
      <WorkspaceNotice v-if="message" :text="i18n.t(message)" tone="error">
        <Button variant="outline" size="sm" @click="retry">{{ i18n.t('commonRetry') }}</Button>
      </WorkspaceNotice>
      <div v-else-if="busy && !learnings" class="grid gap-2" role="status" :aria-label="i18n.t('commonLoading')">
        <Skeleton v-for="n in 3" :key="n" class="h-10 w-full" />
      </div>
      <Table v-else-if="learnings?.length" :aria-label="i18n.t('learningPlural')">
        <TableHeader>
          <TableRow>
            <TableHead>{{ i18n.t('learningTitle') }}</TableHead>
            <TableHead class="text-end">{{ i18n.t('collectionStatusColumn') }}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          <TableRow v-for="entry in learnings" :key="entry.id">
            <TableCell class="font-medium whitespace-normal">
              <RouterLink :to="editorRoute(entry.id, true)" class="underline-offset-4 hover:underline"><bdi v-bind="i18n.content">{{ entry.title }}</bdi></RouterLink>
            </TableCell>
            <TableCell class="text-end"><PublicationBadge :revision="entry.revision" :published-revision="entry.publishedRevision" /></TableCell>
          </TableRow>
        </TableBody>
      </Table>
      <Empty v-else-if="learnings">
        <EmptyHeader>
          <EmptyMedia variant="icon"><domain.learning aria-hidden="true" /></EmptyMedia>
          <EmptyTitle>{{ i18n.t('learningNoStaffLearnings') }}</EmptyTitle>
        </EmptyHeader>
      </Empty>
      <Button v-if="learnings?.length && cursor" variant="outline" class="mt-3 w-full" :disabled="busy" @click="more">{{ i18n.t('savedMore') }}</Button>
    </CardContent>
    <NewLearningDialog v-if="canWrite" v-model:open="creating" :collections="[collection]" :owned="false" />
  </Card>
</template>
