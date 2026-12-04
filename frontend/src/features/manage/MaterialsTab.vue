<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { useRoute } from 'vue-router'
import { BookText, Plus } from '@lucide/vue'
import type { StudyMaterialBank, StudyMaterialSummary } from '@testready/shared'
import { useRequestTask } from '@/app/useRequestTask'
import { useI18nStore } from '@/i18n/store'
import { Button } from '@/ui/components/button'
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '@/ui/components/card'
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/ui/components/empty'
import { Skeleton } from '@/ui/components/skeleton'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/ui/components/table'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import { manager } from './api'
import MaterialEditor from './MaterialEditor.vue'
import PublicationBadge from './PublicationBadge.vue'
import { useManagerRoute } from './useManagerRoute'

/** A collection's study materials, or the material selected in the URL (`material`). */
const props = defineProps<{ collectionId: string; canWrite: boolean; canPublish: boolean }>()
const emit = defineEmits<{ denied: []; published: [] }>()
const i18n = useI18nStore()
const route = useRoute()
const { param } = useManagerRoute()
const selected = param('material')
const { busy, message, run } = useRequestTask(() => emit('denied'))
const materials = ref<StudyMaterialSummary[]>()
const banks = ref<StudyMaterialBank[]>([])
/** A material created in this view keeps its editor mounted when the URL changes from `new` to the saved id. */
const created = ref('')

async function load(signal: AbortSignal) {
  const result = await manager(signal).materials(props.collectionId)
  if (signal.aborted) return
  materials.value = result.materials
  banks.value = result.banks
}
onMounted(() => void run(load))

const link = (id: string) => ({ query: { ...route.query, material: id } })
</script>

<template>
  <MaterialEditor v-if="selected && materials && (selected !== 'new' || canWrite)" :key="selected === created ? 'new' : selected"
    :collection-id="collectionId" :material-id="selected" :banks="banks" :can-write="canWrite" :can-publish="canPublish"
    @saved="id => { if (selected === 'new') created = id; run(load) }" @published="run(load); emit('published')" @denied="emit('denied')" />
  <Card v-else>
    <CardHeader>
      <CardTitle>{{ i18n.t('materialLibrary') }}</CardTitle>
      <CardDescription class="max-sm:col-span-2">{{ i18n.t('materialsHint') }}</CardDescription>
      <CardAction v-if="canWrite" class="max-sm:col-start-1 max-sm:row-span-1 max-sm:row-start-3 max-sm:justify-self-start max-sm:pt-2">
        <Button as-child><RouterLink :to="link('new')"><Plus aria-hidden="true" />{{ i18n.t('materialNew') }}</RouterLink></Button>
      </CardAction>
    </CardHeader>
    <CardContent>
      <WorkspaceNotice v-if="message" tone="error" :text="i18n.t(message)">
        <Button variant="outline" size="sm" type="button" :disabled="busy" @click="run(load)">{{ i18n.t('savedRetry') }}</Button>
      </WorkspaceNotice>
      <div v-else-if="!materials" class="grid gap-2" role="status" :aria-label="i18n.t('managerLoading')">
        <Skeleton v-for="n in 3" :key="n" class="h-10 w-full" />
      </div>
      <Table v-else-if="materials.length" :aria-label="i18n.t('materialLibrary')">
        <TableHeader>
          <TableRow>
            <TableHead>{{ i18n.t('materialTitle') }}</TableHead>
            <TableHead class="text-end">{{ i18n.t('collectionStatusColumn') }}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          <TableRow v-for="row in materials" :key="row.id">
            <TableCell class="font-medium whitespace-normal">
              <RouterLink :to="link(row.id)" class="underline-offset-4 hover:underline"><bdi>{{ row.title }}</bdi></RouterLink>
            </TableCell>
            <TableCell class="text-end"><PublicationBadge :revision="row.revision" :published-revision="row.publishedRevision" /></TableCell>
          </TableRow>
        </TableBody>
      </Table>
      <Empty v-else>
        <EmptyHeader>
          <EmptyMedia variant="icon"><BookText aria-hidden="true" /></EmptyMedia>
          <EmptyTitle>{{ i18n.t('materialEmpty') }}</EmptyTitle>
          <EmptyDescription>{{ i18n.t(canWrite ? 'materialsEmptyCreate' : 'materialsEmptyReadOnly') }}</EmptyDescription>
        </EmptyHeader>
      </Empty>
    </CardContent>
  </Card>
</template>
