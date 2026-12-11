<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useRoute, useRouter, type RouteLocationNormalized } from 'vue-router'
import { toast } from 'vue-sonner'
import { ArrowLeft } from '@lucide/vue'
import { canManageContent, type HostedAccount, type ManagedCollection, type ManagerWorkspace } from '@testready/shared'
import { useRequestTask } from '@/app/useRequestTask'
import { useI18nStore } from '@/i18n/store'
import { Button } from '@/ui/components/button'
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/ui/components/card'
import { Spinner } from '@/ui/components/spinner'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/ui/components/tabs'
import PageHeader from '@/ui/PageHeader.vue'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import { manager } from './api'
import { audienceSummary, collectionForm, collectionFormChanged, collectionFormValid } from './collectionAudience'
import CollectionPreviewTab from './CollectionPreviewTab.vue'
import CollectionSettingsForm from './CollectionSettingsForm.vue'
import CollectionStatusBadge from './CollectionStatusBadge.vue'
import ConfirmAction from '@/ui/ConfirmAction.vue'
import DiscardChangesGuard from '@/ui/DiscardChangesGuard.vue'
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
const { busy, message, run } = useRequestTask()
const tabs = [
  { id: 'practice', label: 'managerResources' },
  { id: 'exams', label: 'navExams' },
  { id: 'materials', label: 'materialLibrary' },
  { id: 'learnings', label: 'learningPlural' },
  { id: 'preview', label: 'collectionPreview' },
  { id: 'settings', label: 'collectionSettings' },
] as const
type Tab = typeof tabs[number]['id']
const tab = computed<Tab>(() => tabs.find(item => item.id === route.params.tab)?.id ?? 'practice')

const id = computed(() => props.collection.id)
const canWrite = computed(() => canManageContent(props.actor, 'content.write', id.value))
const canPublish = computed(() => canManageContent(props.actor, 'content.publish', id.value))
const canEditAudience = computed(() => canWrite.value && props.collection.groupIds !== null &&
  canManageContent(props.actor, 'content.audience.write', id.value))
/** The preview is edited with the audience grant, as the audience is. */
const canEditPreview = computed(() => canWrite.value && canManageContent(props.actor, 'content.audience.write', id.value))
const audience = computed(() => audienceSummary(props.collection, props.workspace.groups, i18n.t))

const form = ref(collectionForm(props.collection))
const showErrors = ref(false)
const settingsDirty = computed(() => collectionFormChanged(form.value, props.collection))
/** A refreshed collection replaces the draft unless the draft holds edits that are not yet saved. */
watch(() => props.collection, (next, previous) => {
  if (!collectionFormChanged(form.value, previous) || !collectionFormChanged(form.value, next)) form.value = collectionForm(next)
})
const publishBlocker = computed(() => settingsDirty.value ? 'collectionSaveSettingsFirst'
  : !props.collection.hasPublishedContent ? 'collectionPublishNeedsContent' : null)

/** Switching tabs or records keeps this collection open, so its settings draft survives. */
const sameCollection = (to: RouteLocationNormalized, from: RouteLocationNormalized) =>
  to.params.id === from.params.id && to.meta.managerSection === from.meta.managerSection

function selectTab(value: string | number) {
  void router.push({ name: 'manager-collection', params: { id: props.collection.id, tab: value === 'practice' ? '' : String(value) } })
}

function back() {
  void router.push({ name: 'manager', query: { section: 'collections' } })
}

function saveSettings() {
  const draft = form.value
  showErrors.value = true
  if (!canWrite.value || !settingsDirty.value || !collectionFormValid(draft)) return
  return run(async signal => {
    const { collection } = await manager(signal).collection({ ...draft, title: draft.title.trim(), groupIds: draft.audience === 'groups' ? draft.groupIds : [] })
    if (signal.aborted) return
    emit('change', collection)
    toast.success(i18n.t('managerSaved'))
  }, 'managerUpdateError')
}

function setStatus(action: 'publish' | 'archive', done?: () => void) {
  if (!canPublish.value || settingsDirty.value) return
  const { revision } = props.collection
  return run(async signal => {
    let collection: ManagedCollection
    try {
      ({ collection } = await manager(signal).collectionStatus(id.value, revision, action))
    } catch (error) {
      // A refused change leaves the collection as someone else saved it; show that before the next attempt.
      await props.refresh(signal)
      throw error
    }
    if (signal.aborted) return
    emit('change', collection)
    done?.()
    toast.success(i18n.t(action === 'publish' ? 'collectionPublished' : 'collectionArchived'))
  }, 'managerUpdateError')
}

/** Publishing or withdrawing content can make the collection publishable, and changes what lectures can link to. */
function contentChanged() {
  void run(props.refresh, 'requestLoadFailed')
}
</script>

<template>
  <div class="grid min-w-0 gap-6">
    <DiscardChangesGuard :dirty="settingsDirty" :same-view="sameCollection" />
    <Button variant="ghost" size="sm" type="button" class="-ms-2 justify-self-start" @click="back">
      <ArrowLeft class="rtl:rotate-180" aria-hidden="true" />{{ i18n.t('managerCollections') }}
    </Button>
    <PageHeader :title="collection.title" :description="i18n.t('collectionAudienceSummary', { audience })">
      <CollectionStatusBadge :status="collection.status" />
      <Button v-if="canPublish && collection.status !== 'published'" type="button" :disabled="busy || !!publishBlocker"
        :aria-describedby="publishBlocker ? 'collection-publish-blocker' : undefined" @click="setStatus('publish')">
        <Spinner v-if="busy" aria-hidden="true" />{{ i18n.t(collection.status === 'archived' ? 'collectionRepublish' : 'managerPublishCollection') }}
      </Button>
    </PageHeader>
    <p v-if="canPublish && collection.status !== 'published' && publishBlocker" id="collection-publish-blocker" class="-mt-3 text-sm text-muted-foreground">
      {{ i18n.t(publishBlocker) }}
    </p>
    <WorkspaceNotice v-if="message && tab !== 'settings'" tone="error" :text="i18n.t(message)" />

    <Tabs :model-value="tab" class="min-w-0 gap-4" @update:model-value="selectTab">
      <TabsList class="grid h-auto w-full grid-cols-2 sm:inline-flex sm:h-9 sm:w-fit">
        <TabsTrigger v-for="item in tabs" :key="item.id" :value="item.id" class="h-8 px-3 sm:h-[calc(100%-1px)] sm:flex-none">{{ i18n.t(item.label) }}</TabsTrigger>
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
        <CollectionPreviewTab :key="collection.id" :collection="collection" :groups="workspace.groups" :can-edit="canEditPreview"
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
              <WorkspaceNotice v-if="message" tone="error" :text="i18n.t(message)" />
            </CardContent>
            <CardFooter v-if="canWrite" class="flex flex-wrap gap-2 border-t">
              <Button type="submit" :disabled="busy || !settingsDirty">{{ i18n.t('managerSaveCollection') }}</Button>
              <Button v-if="settingsDirty" variant="ghost" type="button" :disabled="busy" @click="form = collectionForm(collection); showErrors = false">
                {{ i18n.t('contentDiscard') }}
              </Button>
            </CardFooter>
          </form>
        </Card>
        <Card v-if="canPublish && collection.status === 'published'" class="max-w-3xl">
          <CardHeader>
            <CardTitle>{{ i18n.t('managerArchiveCollection') }}</CardTitle>
            <CardDescription>{{ i18n.t('collectionArchiveEffect') }}</CardDescription>
          </CardHeader>
          <CardFooter class="border-t">
            <ConfirmAction :title="i18n.t('managerArchiveCollection')" :target="collection.title" :description="i18n.t('collectionArchiveEffect')"
              :confirm-label="i18n.t('managerArchiveCollection')" destructive :busy="busy" :error="message && i18n.t(message)"
              @confirm="done => setStatus('archive', done)">
              <Button variant="outline" type="button" class="text-destructive hover:text-destructive" :disabled="busy || settingsDirty">
                {{ i18n.t('managerArchiveCollection') }}
              </Button>
            </ConfirmAction>
            <p v-if="settingsDirty" class="ms-3 text-sm text-muted-foreground">{{ i18n.t('collectionSaveSettingsFirst') }}</p>
          </CardFooter>
        </Card>
      </TabsContent>
    </Tabs>
  </div>
</template>
