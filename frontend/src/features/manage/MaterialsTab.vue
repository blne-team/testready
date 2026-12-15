<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { Plus } from '@lucide/vue'
import type { ManagedMaterial, MaterialBank } from '@testready/shared'
import { useRequestTask } from '@/app/useRequestTask'
import { useI18nStore } from '@/i18n/store'
import { Button } from '@/ui/components/button'
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '@/ui/components/card'
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/ui/components/empty'
import LoadingState from '@/ui/LoadingState.vue'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/ui/components/table'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import { managerApi } from './api'
import MaterialEditor from './MaterialEditor.vue'
import PublicationBadge from '@/ui/PublicationBadge.vue'
import { useCollectionItem } from './collectionItem'
import { byTitle, withSavedRow } from './savedRow'
import { domainIcons as domain } from '@/ui/domainIcons'

/** A collection's materials, or the material selected in the URL (`:item` in its address). */
const props = defineProps<{ collectionId: string; canWrite: boolean; canPublish: boolean }>()
const emit = defineEmits<{ published: [] }>()
const i18n = useI18nStore()
const { selected, link } = useCollectionItem('materials')
const { busy, message, run } = useRequestTask()
const materials = ref<ManagedMaterial[]>()
const banks = ref<MaterialBank[]>([])
/** A material created in this view keeps its editor mounted when the URL changes from `new` to the saved id. */
const created = ref('')

function saved(material: ManagedMaterial) {
  if (selected.value === 'new') created.value = material.id
  if (materials.value) materials.value = withSavedRow(materials.value, material, i18n.locale, byTitle)
}

function published(material: ManagedMaterial) {
  saved(material)
  emit('published')
}

function load() {
  return run(async signal => {
    const result = await managerApi.materials(props.collectionId, signal)
    if (signal.aborted) return
    materials.value = result.materials
    banks.value = result.banks
  }, 'requestLoadFailed')
}
onMounted(load)

</script>

<template>
  <MaterialEditor v-if="selected && materials && (selected !== 'new' || canWrite)" :key="selected === created ? 'new' : selected"
    :collection-id="collectionId" :material-id="selected" :banks="banks" :can-write="canWrite" :can-publish="canPublish"
    @saved="saved" @published="published" />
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
        <Button variant="outline" size="sm" type="button" :disabled="busy" @click="load()">{{ i18n.t('commonRetry') }}</Button>
      </WorkspaceNotice>
      <LoadingState v-else-if="!materials" />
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
          <EmptyMedia variant="icon"><domain.material aria-hidden="true" /></EmptyMedia>
          <EmptyTitle>{{ i18n.t('materialEmpty') }}</EmptyTitle>
          <EmptyDescription>{{ i18n.t(canWrite ? 'materialsEmptyCreate' : 'materialsEmptyReadOnly') }}</EmptyDescription>
        </EmptyHeader>
      </Empty>
    </CardContent>
  </Card>
</template>
