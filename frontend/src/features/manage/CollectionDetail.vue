<script setup lang="ts">
import BackLink from '@/ui/BackLink.vue'
import { computed, ref } from 'vue'
import { useRoute, useRouter, type RouteLocationNormalized } from 'vue-router'
import { toast } from 'vue-sonner'
import { canManageContent, type HostedAccount, type ManagedCollection, type ManagerWorkspace } from '@testready/shared'
import { collectionTabs, managerLinks, type CollectionTab } from '@/app/navigation'
import { useDraft } from '@/app/useDraft'
import { useRequestTask } from '@/app/useRequestTask'
import type { TextKey } from '@/i18n/messages'
import { useI18nStore } from '@/i18n/store'
import { Button } from '@/ui/components/button'
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/ui/components/card'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/ui/components/tabs'
import PageHeader from '@/ui/PageHeader.vue'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import { managerApi } from './api'
import { audienceSummary, collectionForm, collectionFormValid } from './collectionAudience'
import CollectionPreviewTab from './CollectionPreviewTab.vue'
import CollectionSettingsForm from './CollectionSettingsForm.vue'
import CollectionStatusBadge from './CollectionStatusBadge.vue'
import DiscardChangesGuard from '@/ui/DiscardChangesGuard.vue'
import PublicationActions from '@/ui/PublicationActions.vue'
import ExamsTab from './ExamsTab.vue'
import MaterialsTab from './MaterialsTab.vue'
import PracticeSetsTab from './PracticeSetsTab.vue'

/**
 * One collection: its publication state and actions, and tabs for what learners study in it (practice sets, exams, study
 * materials and learnings) and its settings. The tab and the selected record live in the URL.
 */
const props = defineProps<{ actor: HostedAccount; workspace: ManagerWorkspace; collection: ManagedCollection; refresh: (signal: AbortSignal) => Promise<void> }>()
const emit = defineEmits<{ change: [collection: ManagedCollection] }>()
const i18n = useI18nStore()
const route = useRoute()
const router = useRouter()
const { busy, message, failure, run } = useRequestTask()
const tabLabels = {
  practice: 'managerPracticeSets', exams: 'navExams', materials: 'materialLibrary', learnings: 'learningPlural', preview: 'collectionPreview',
  settings: 'collectionSettings',
} as const satisfies Record<CollectionTab, TextKey>
const tab = computed<CollectionTab>(() => collectionTabs.find(item => item === route.params.tab) ?? 'practice')

const id = computed(() => props.collection.id)
const canWrite = computed(() => canManageContent(props.actor, 'content.write', id.value))
const canPublish = computed(() => canManageContent(props.actor, 'content.publish', id.value))
const canEditAudience = computed(() => canWrite.value && props.collection.groupIds !== null &&
  canManageContent(props.actor, 'content.audience.write', id.value))
/** The preview is edited with the audience grant, as the audience is. */
const canEditPreview = computed(() => canWrite.value && canManageContent(props.actor, 'content.audience.write', id.value))
const audience = computed(() => audienceSummary(props.collection, props.workspace.groups, i18n.t))

const { draft: form, dirty: settingsDirty, reset } = useDraft(() => collectionForm(props.collection))
const showErrors = ref(false)
const conflict = computed(() => failure.value?.status === 409)
const publishBlocker = computed(() => settingsDirty.value ? 'collectionSaveSettingsFirst'
  : !props.collection.hasPublishedContent ? 'collectionPublishNeedsContent' : undefined)
/** A collection is published as it stands: its settings need no publishing of their own, so a published one is current. */
const publishedRevision = computed(() => props.collection.status === 'published' ? props.collection.revision : null)
const archive = computed(() => ({ label: 'managerArchiveCollection', description: 'collectionArchiveEffect', target: props.collection.title, destructive: true }) as const)

function discard() {
  reset()
  showErrors.value = false
}

/** Switching tabs or records keeps this collection open, so its settings draft survives. */
const sameCollection = (to: RouteLocationNormalized, from: RouteLocationNormalized) =>
  to.name === 'manager-collection' && from.name === 'manager-collection' && to.params.id === from.params.id

function selectTab(value: string | number) {
  const next = collectionTabs.find(item => item === value)
  if (next) void router.push(managerLinks.collection(props.collection.id, next))
}

function saveSettings() {
  const draft = form.value
  showErrors.value = true
  if (!canWrite.value || !settingsDirty.value || !collectionFormValid(draft)) return
  return run(async signal => {
    const { collection } = await managerApi.collection({ ...draft, title: draft.title.trim(), groupIds: draft.audience === 'groups' ? draft.groupIds : [] }, signal)
    if (signal.aborted) return
    emit('change', collection)
    showErrors.value = false
    toast.success(i18n.t('managerSaved'))
  }, 'commonSaveError')
}

/** After a conflict: the collection as it is saved now replaces the draft. */
function reloadSettings() {
  return run(async signal => {
    await props.refresh(signal)
    if (!signal.aborted) discard()
  }, 'requestLoadFailed')
}

function setStatus(status: 'publish' | 'withdraw', done?: () => void) {
  if (!canPublish.value || settingsDirty.value) return
  const { revision } = props.collection
  const action = status === 'publish' ? 'publish' : 'archive'
  return run(async signal => {
    let collection: ManagedCollection
    try {
      ({ collection } = await managerApi.collectionStatus(id.value, revision, action, signal))
    } catch (error) {
      // A refused change leaves the collection as someone else saved it; show that before the next attempt.
      await props.refresh(signal)
      throw error
    }
    if (signal.aborted) return
    emit('change', collection)
    done?.()
    toast.success(i18n.t(action === 'publish' ? 'collectionPublished' : 'collectionArchived'))
  }, 'commonSaveError')
}

/** Publishing or withdrawing content can make the collection publishable, and changes what lectures can link to. */
function contentChanged() {
  void run(props.refresh, 'requestLoadFailed')
}
</script>

<template>
  <div class="grid min-w-0 gap-6">
    <DiscardChangesGuard :dirty="settingsDirty" :same-view="sameCollection" />
    <BackLink :to="{ name: 'manager-collections' }" :label="i18n.t('managerCollections')" />
    <PageHeader :title="collection.title" :description="i18n.t('collectionAudienceSummary', { audience })">
      <CollectionStatusBadge :status="collection.status" />
      <PublicationActions :revision="collection.revision" :published-revision="publishedRevision" :can-publish="canPublish" :busy="busy"
        :publish-label="collection.status === 'archived' ? 'collectionRepublish' : 'managerPublishCollection'" :publish-blocker="publishBlocker"
        :withdrawal="archive" :withdraw-disabled="settingsDirty" :error="message && i18n.t(message)" hide-badge @status="setStatus" />
    </PageHeader>
    <WorkspaceNotice v-if="message && tab !== 'settings'" tone="error" :text="i18n.t(message)" />

    <Tabs :model-value="tab" class="min-w-0 gap-4" @update:model-value="selectTab">
      <TabsList class="grid h-auto w-full grid-cols-2 sm:inline-flex sm:h-9 sm:w-fit">
        <TabsTrigger v-for="item in collectionTabs" :key="item" :value="item" class="h-8 px-3 sm:h-[calc(100%-1px)] sm:flex-none">{{ i18n.t(tabLabels[item]) }}</TabsTrigger>
      </TabsList>
      <TabsContent value="practice" class="min-w-0">
        <PracticeSetsTab :collection-id="collection.id" :can-write="canWrite" :can-publish="canPublish" @published="contentChanged" />
      </TabsContent>
      <TabsContent v-if="tab === 'exams'" value="exams" class="min-w-0">
        <ExamsTab :key="collection.id" :collection-id="collection.id" :can-write="canWrite" :can-publish="canPublish" @published="contentChanged" />
      </TabsContent>
      <TabsContent value="materials" class="min-w-0">
        <MaterialsTab :collection-id="collection.id" :can-write="canWrite" :can-publish="canPublish" @published="contentChanged" />
      </TabsContent>
      <TabsContent value="learnings" class="min-w-0">
        <RouterView name="learnings" :key="collection.id" :collection="collection" :can-write="canWrite" />
      </TabsContent>
      <TabsContent v-if="tab === 'preview'" value="preview" class="min-w-0">
        <CollectionPreviewTab :key="collection.id" :collection="collection" :groups="workspace.groups" :can-edit="canEditPreview" :refresh="refresh"
          @change="next => emit('change', next)" />
      </TabsContent>
      <TabsContent value="settings" class="grid min-w-0 gap-6">
        <Card class="max-w-3xl">
          <form class="contents" novalidate @submit.prevent="saveSettings">
            <CardHeader>
              <CardTitle>{{ i18n.t('collectionSettings') }}</CardTitle>
              <CardDescription>{{ i18n.t('collectionSettingsHint') }}</CardDescription>
            </CardHeader>
            <CardContent class="grid gap-4">
              <fieldset class="min-w-0" :disabled="busy">
                <CollectionSettingsForm v-model="form" :groups="workspace.groups" :can-edit-title="canWrite" :can-edit-audience="canEditAudience"
                  :show-errors="showErrors" />
              </fieldset>
              <WorkspaceNotice v-if="message" tone="error" :text="i18n.t(message)">
                <Button v-if="conflict" variant="outline" size="sm" type="button" :disabled="busy" @click="reloadSettings">{{ i18n.t('commonReload') }}</Button>
              </WorkspaceNotice>
            </CardContent>
            <CardFooter v-if="canWrite" class="flex flex-wrap gap-2 border-t">
              <Button type="submit" :disabled="busy || !settingsDirty">{{ i18n.t('managerSaveCollection') }}</Button>
              <Button v-if="settingsDirty" variant="ghost" type="button" :disabled="busy" @click="discard">{{ i18n.t('commonDiscardChanges') }}</Button>
            </CardFooter>
          </form>
        </Card>
      </TabsContent>
    </Tabs>
  </div>
</template>
