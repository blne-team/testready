<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { toast } from 'vue-sonner'
import { Plus } from '@lucide/vue'
import type { PracticeSetSummary } from '@testready/shared'
import { useRouter } from 'vue-router'
import { pageAccess } from '@/app/pageAccess'
import { useSignedInAccount } from '@/app/signedInAccount'
import { useRequestTask } from '@/app/useRequestTask'
import { useI18nStore } from '@/i18n/store'
import { Badge } from '@/ui/components/badge'
import { Button } from '@/ui/components/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/ui/components/card'
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/ui/components/empty'
import LoadingState from '@/ui/LoadingState.vue'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/ui/components/table'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import { managerApi } from './api'
import PracticeSetEditor from './PracticeSetEditor.vue'
import PracticeSetImportDialog from './PracticeSetImportDialog.vue'
import PublicationBadge from '@/ui/PublicationBadge.vue'
import { useCollectionItem } from './collectionItem'
import { byTitle, withSavedRow } from './savedRow'
import { domainIcons as domain } from '@/ui/domainIcons'

/** A collection's practice sets, or the set selected in the URL (`:item` in its address). */
const props = defineProps<{ collectionId: string; canWrite: boolean; canPublish: boolean }>()
const emit = defineEmits<{ published: [] }>()
const i18n = useI18nStore()
const { selected, link, open } = useCollectionItem('practice')
const { busy, message, run } = useRequestTask()
const practiceSets = ref<PracticeSetSummary[]>()
const account = useSignedInAccount()
/** Generate saves questions into practice sets, so the empty state points to it when the account can open it. */
const router = useRouter()
const canGenerate = computed(() => pageAccess(router.resolve({ name: 'generate' }), account.value) === 'open')
/** A set created in this view keeps its editor mounted when the URL changes from `new` to the saved id. */
const created = ref('')

function load() {
  return run(async signal => {
    const result = await managerApi.practiceSets(props.collectionId, signal)
    if (!signal.aborted) practiceSets.value = result.practiceSets
  }, 'requestLoadFailed')
}
onMounted(load)

function saved(practiceSet: PracticeSetSummary) {
  if (selected.value === 'new') created.value = practiceSet.id
  if (practiceSets.value) practiceSets.value = withSavedRow(practiceSets.value, practiceSet, i18n.locale, byTitle)
}

function published(practiceSet: PracticeSetSummary) {
  saved(practiceSet)
  emit('published')
}

function onImported(id: string) {
  toast.success(i18n.t('practiceSetSaved'))
  void open(id)
  void load()
}

</script>

<template>
  <PracticeSetEditor v-if="selected && (selected !== 'new' || canWrite)" :key="selected === created ? 'new' : selected" :collection-id="collectionId"
    :practice-set-id="selected" :can-write="canWrite" :can-publish="canPublish" @saved="saved" @published="published" />
  <Card v-else>
    <CardHeader>
      <CardTitle>{{ i18n.t('managerPracticeSets') }}</CardTitle>
      <CardDescription>{{ i18n.t('practiceSetsHint') }}</CardDescription>
      <div v-if="canWrite" class="flex flex-wrap gap-2 pt-1">
        <Button as-child><RouterLink :to="link('new')"><Plus aria-hidden="true" />{{ i18n.t('managerNewPracticeSet') }}</RouterLink></Button>
        <PracticeSetImportDialog :collection-id="collectionId" @imported="onImported" />
      </div>
    </CardHeader>
    <CardContent>
      <WorkspaceNotice v-if="message" tone="error" :text="i18n.t(message)">
        <Button variant="outline" size="sm" type="button" :disabled="busy" @click="load()">{{ i18n.t('commonRetry') }}</Button>
      </WorkspaceNotice>
      <LoadingState v-else-if="!practiceSets" />
      <Table v-else-if="practiceSets.length" :aria-label="i18n.t('managerPracticeSets')">
        <TableHeader>
          <TableRow>
            <TableHead>{{ i18n.t('managerPracticeSetTitle') }}</TableHead>
            <TableHead class="text-end">{{ i18n.t('collectionStatusColumn') }}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          <TableRow v-for="row in practiceSets" :key="row.id">
            <TableCell class="font-medium whitespace-normal">
              <RouterLink :to="link(row.id)" class="underline-offset-4 hover:underline"><bdi>{{ row.title }}</bdi></RouterLink>
              <Badge v-if="row.examOnly" variant="secondary" class="ms-2 align-middle">{{ i18n.t('practiceSetExamOnly') }}</Badge>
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
