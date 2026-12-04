<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type { RouteLocationNormalized } from 'vue-router'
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
import CollectionSettingsForm from './CollectionSettingsForm.vue'
import CollectionStatusBadge from './CollectionStatusBadge.vue'
import ConfirmAction from './ConfirmAction.vue'
import DiscardChangesGuard from '@/ui/DiscardChangesGuard.vue'
import LearningTab from './LearningTab.vue'
import MaterialsTab from './MaterialsTab.vue'
import PracticeSetsTab from './PracticeSetsTab.vue'
import TutorGuideTab from './TutorGuideTab.vue'
import { useLessonWorkspace } from './useLessonWorkspace'
import { useManagerRoute } from './useManagerRoute'

/**
 * One collection: its publication state and actions, and tabs for what learners study in it (practice sets, study
 * materials, guided learning, the tutor guide) and its settings. The tab and the selected record live in the URL.
 */
const props = defineProps<{ actor: HostedAccount; workspace: ManagerWorkspace; collection: ManagedCollection; refresh: (signal: AbortSignal) => Promise<void> }>()
const emit = defineEmits<{ denied: [] }>()
const i18n = useI18nStore()
const { param, open } = useManagerRoute()
const { busy, message, run } = useRequestTask(() => emit('denied'))
const tabs = [
  { id: 'practice', label: 'managerResources' },
  { id: 'materials', label: 'materialLibrary' },
  { id: 'learning', label: 'learningTitle' },
  { id: 'guide', label: 'lessonGuide' },
  { id: 'settings', label: 'collectionSettings' },
] as const
type Tab = typeof tabs[number]['id']
const tabParam = param('tab')
const tab = computed<Tab>(() => tabs.find(item => item.id === tabParam.value)?.id ?? 'practice')
const selectionKeys = { resource: undefined, material: undefined, space: undefined, lesson: undefined, parent: undefined }

const id = computed(() => props.collection.id)
const canWrite = computed(() => canManageContent(props.actor, 'content.write', id.value))
const canPublish = computed(() => canManageContent(props.actor, 'content.publish', id.value))
const canEditAudience = computed(() => canWrite.value && props.collection.groupIds !== null &&
  canManageContent(props.actor, 'content.audience.write', id.value))
const canTest = computed(() => canManageContent(props.actor, 'content.tutor.preview', id.value))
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

const lessons = useLessonWorkspace(() => id.value, () => emit('denied'))
watch(tab, value => {
  if (value === 'learning' || value === 'guide') void lessons.ensure()
}, { immediate: true })

/** Switching tabs or records keeps this collection open, so its settings draft survives. */
const sameCollection = (to: RouteLocationNormalized, from: RouteLocationNormalized) =>
  to.query.collection === from.query.collection && to.query.section === from.query.section

function selectTab(value: string | number) {
  void open({ tab: value === 'practice' ? undefined : String(value), ...selectionKeys })
}

function back() {
  void open({ collection: undefined, tab: undefined, ...selectionKeys })
}

function saveSettings() {
  const draft = form.value
  showErrors.value = true
  if (!canWrite.value || !settingsDirty.value || !collectionFormValid(draft)) return
  return run(async signal => {
    await manager(signal).collection({ ...draft, title: draft.title.trim(), groupIds: draft.audience === 'groups' ? draft.groupIds : [] })
    await props.refresh(signal)
    if (!signal.aborted) toast.success(i18n.t('managerSaved'))
  })
}

function setStatus(action: 'publish' | 'archive', done?: () => void) {
  if (!canPublish.value || settingsDirty.value) return
  const { revision } = props.collection
  return run(async signal => {
    try {
      await manager(signal).collectionStatus(id.value, revision, action)
    } finally {
      await props.refresh(signal)
    }
    if (signal.aborted) return
    done?.()
    toast.success(i18n.t(action === 'publish' ? 'collectionPublished' : 'collectionArchived'))
  })
}

/** Publishing or withdrawing content can make the collection publishable, and changes what lessons can link to. */
function contentChanged() {
  lessons.invalidate()
  void run(props.refresh)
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
      <template v-if="canPublish">
        <ConfirmAction v-if="collection.status === 'published'" :title="i18n.t('managerArchiveCollection')" :target="collection.title"
          :description="i18n.t('collectionArchiveEffect')" :confirm-label="i18n.t('managerArchiveCollection')" destructive :busy="busy"
          :error="message && i18n.t(message)" @confirm="done => setStatus('archive', done)">
          <Button variant="outline" type="button" :disabled="busy || settingsDirty">{{ i18n.t('managerArchiveCollection') }}</Button>
        </ConfirmAction>
        <Button v-else type="button" :disabled="busy || !!publishBlocker" :aria-describedby="publishBlocker ? 'collection-publish-blocker' : undefined"
          @click="setStatus('publish')">
          <Spinner v-if="busy" aria-hidden="true" />{{ i18n.t(collection.status === 'archived' ? 'collectionRepublish' : 'managerPublishCollection') }}
        </Button>
      </template>
    </PageHeader>
    <p v-if="canPublish && collection.status !== 'published' && publishBlocker" id="collection-publish-blocker" class="-mt-3 text-sm text-muted-foreground">
      {{ i18n.t(publishBlocker) }}
    </p>
    <WorkspaceNotice v-if="message && tab !== 'settings'" tone="error" :text="i18n.t(message)" />

    <Tabs :model-value="tab" class="min-w-0 gap-4" @update:model-value="selectTab">
      <div class="-mx-1 overflow-x-auto px-1 pb-1">
        <TabsList>
          <TabsTrigger v-for="item in tabs" :key="item.id" :value="item.id" class="flex-none px-3">{{ i18n.t(item.label) }}</TabsTrigger>
        </TabsList>
      </div>
      <TabsContent value="practice" class="min-w-0">
        <PracticeSetsTab :collection-id="collection.id" :can-write="canWrite" :can-publish="canPublish" @published="contentChanged" @denied="emit('denied')" />
      </TabsContent>
      <TabsContent value="materials" class="min-w-0">
        <MaterialsTab :collection-id="collection.id" :can-write="canWrite" :can-publish="canPublish" @published="contentChanged" @denied="emit('denied')" />
      </TabsContent>
      <TabsContent value="learning" class="min-w-0">
        <LearningTab :collection-id="collection.id" :lessons="lessons" :can-write="canWrite" :can-publish="canPublish"
          @published="contentChanged" @denied="emit('denied')" />
      </TabsContent>
      <TabsContent value="guide" class="min-w-0">
        <TutorGuideTab :collection-id="collection.id" :lessons="lessons" :can-write="canWrite" :can-publish="canPublish" :can-test="canTest"
          @denied="emit('denied')" />
      </TabsContent>
      <TabsContent value="settings" class="min-w-0">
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
      </TabsContent>
    </Tabs>
  </div>
</template>
