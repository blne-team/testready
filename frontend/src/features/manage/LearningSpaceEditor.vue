<script setup lang="ts">
import { computed, onMounted, ref, useId } from 'vue'
import { useRoute } from 'vue-router'
import { toast } from 'vue-sonner'
import { FilePlus, FolderPlus } from '@lucide/vue'
import { lessonLimits, supportedLocales, type LessonWorkspace } from '@testready/shared'
import { useRequestTask } from '@/app/useRequestTask'
import { useI18nStore } from '@/i18n/store'
import { Button } from '@/ui/components/button'
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '@/ui/components/card'
import { Field, FieldDescription, FieldGroup, FieldLabel } from '@/ui/components/field'
import { Input } from '@/ui/components/input'
import { NativeSelect, NativeSelectOption } from '@/ui/components/native-select'
import { Skeleton } from '@/ui/components/skeleton'
import { Spinner } from '@/ui/components/spinner'
import { Textarea } from '@/ui/components/textarea'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import { manager, type LearningSpaceForm } from './api'
import ConfirmAction from './ConfirmAction.vue'
import LearningSourcePicker from './LearningSourcePicker.vue'
import PublicationBadge from './PublicationBadge.vue'
import { useDiscardGuard } from './useDiscardGuard'
import { useManagerRoute } from './useManagerRoute'

/** Edits a learning space (a course or a topic within one): its title, place in the outline, overview and linked sources. */
const props = defineProps<{
  workspace: LessonWorkspace
  collectionId: string
  spaceId: string
  parentId: string
  canWrite: boolean
  canPublish: boolean
}>()
const emit = defineEmits<{ denied: []; saved: [id: string]; published: [] }>()
const i18n = useI18nStore()
const id = useId()
const route = useRoute()
const { open } = useManagerRoute()
const { busy, message, run } = useRequestTask(() => emit('denied'))
const draft = ref<LearningSpaceForm>()
const saved = ref('')
const dirty = computed(() => !!draft.value && JSON.stringify(draft.value) !== saved.value)
const sourcesCurrent = computed(() => !!draft.value && draft.value.references.every(ref =>
  props.workspace.materials.some(material => material.id === ref.materialId && material.revision === ref.revision)))
const valid = computed(() => !!draft.value?.title.trim() && Number.isInteger(draft.value.position) &&
  draft.value.position >= 1 && draft.value.position <= lessonLimits.position)
const parents = computed(() => props.workspace.spaces.filter(space => space.id !== draft.value?.id))

useDiscardGuard(() => props.canWrite && dirty.value)

async function load(signal: AbortSignal, spaceId = props.spaceId) {
  const { space } = await manager(signal).learningSpace(spaceId)
  if (signal.aborted) return
  draft.value = space
  saved.value = JSON.stringify(space)
}

onMounted(() => {
  if (props.spaceId !== 'new') return void run(load, undefined, 'learningSpaceUnavailable')
  const parentId = props.workspace.spaces.some(space => space.id === props.parentId) ? props.parentId : null
  const siblings = props.workspace.spaces.filter(space => space.parentId === parentId)
  const parent = props.workspace.spaces.find(space => space.id === parentId)
  draft.value = {
    id: crypto.randomUUID(), collectionId: props.collectionId, parentId, title: '', locale: parent?.locale ?? i18n.locale,
    position: Math.max(0, ...siblings.map(space => space.position)) + 1, description: '', references: [], revision: null, publishedRevision: null,
  }
  saved.value = JSON.stringify(draft.value)
})

function save() {
  const space = draft.value
  if (!space || !props.canWrite || !valid.value) return
  return run(async signal => {
    await manager(signal).saveLearningSpace(space)
    await load(signal, space.id)
    if (signal.aborted) return
    emit('saved', space.id)
    toast.success(i18n.t('learningSpaceSaved'))
    if (props.spaceId === 'new') await open({ space: space.id, parent: undefined }, { replace: true })
  })
}

function setStatus(action: 'publish' | 'withdraw', done?: () => void) {
  const space = draft.value
  if (!space || space.revision === null || !props.canPublish || dirty.value) return
  const revision = space.revision
  return run(async signal => {
    await manager(signal).learningSpaceStatus(space.id, revision, action)
    await load(signal, space.id)
    if (signal.aborted) return
    done?.()
    emit('published')
    toast.success(i18n.t(action === 'publish' ? 'learningSpacePublished' : 'learningSpaceWithdrawn'))
  })
}

const link = (patch: Record<string, string | undefined>) => ({ query: { ...route.query, ...patch } })
</script>

<template>
  <WorkspaceNotice v-if="!draft && message" tone="error" :text="i18n.t(message)" />
  <div v-else-if="!draft" class="grid gap-4" role="status" :aria-label="i18n.t('managerLoading')">
    <Skeleton class="h-72 w-full" />
  </div>
  <form v-else class="grid min-w-0 gap-4" @submit.prevent="save">
    <Card>
      <CardHeader>
        <CardTitle class="text-lg wrap-break-word">{{ draft.title.trim() || i18n.t('learningNewSpace') }}</CardTitle>
        <CardDescription>{{ i18n.t(draft.parentId ? 'learningSpaceTopicHint' : 'learningSpaceCourseHint') }}</CardDescription>
        <CardAction><PublicationBadge :revision="draft.revision" :published-revision="draft.publishedRevision" /></CardAction>
      </CardHeader>
      <CardContent class="grid gap-6">
        <div v-if="canWrite && draft.revision !== null" class="flex flex-wrap gap-2">
          <Button variant="outline" size="sm" as-child>
            <RouterLink :to="link({ lesson: 'new', space: draft.id, parent: undefined })"><FilePlus aria-hidden="true" />{{ i18n.t('lessonNew') }}</RouterLink>
          </Button>
          <Button variant="outline" size="sm" as-child>
            <RouterLink :to="link({ space: 'new', parent: draft.id, lesson: undefined })"><FolderPlus aria-hidden="true" />{{ i18n.t('learningNewChild') }}</RouterLink>
          </Button>
        </div>
        <fieldset class="min-w-0" :disabled="busy || !canWrite">
          <FieldGroup>
            <Field>
              <FieldLabel :for="id + '-title'">{{ i18n.t('learningSpaceName') }}</FieldLabel>
              <Input :id="id + '-title'" v-model="draft.title" required :maxlength="lessonLimits.title" />
            </Field>
            <div class="grid gap-4 sm:grid-cols-3">
              <Field>
                <FieldLabel :for="id + '-parent'">{{ i18n.t('learningSpaceParent') }}</FieldLabel>
                <NativeSelect :id="id + '-parent'" v-model="draft.parentId" :disabled="draft.revision !== null">
                  <NativeSelectOption :value="null">{{ i18n.t('learningSpaceRoot') }}</NativeSelectOption>
                  <NativeSelectOption v-for="space in parents" :key="space.id" :value="space.id">{{ space.title }}</NativeSelectOption>
                </NativeSelect>
              </Field>
              <Field>
                <FieldLabel :for="id + '-locale'">{{ i18n.t('materialLanguage') }}</FieldLabel>
                <NativeSelect :id="id + '-locale'" v-model="draft.locale">
                  <NativeSelectOption v-for="locale in supportedLocales" :key="locale.code" :value="locale.code">{{ locale.nativeName }}</NativeSelectOption>
                </NativeSelect>
              </Field>
              <Field>
                <FieldLabel :for="id + '-position'">{{ i18n.t('lessonOrder') }}</FieldLabel>
                <Input :id="id + '-position'" v-model.number="draft.position" type="number" min="1" :max="lessonLimits.position" required />
              </Field>
            </div>
            <Field>
              <FieldLabel :for="id + '-overview'">{{ i18n.t('learningSpaceOverview') }}</FieldLabel>
              <Textarea :id="id + '-overview'" v-model="draft.description" rows="5" :maxlength="lessonLimits.body" />
            </Field>
            <LearningSourcePicker :key="draft.id" v-model="draft.references" :materials="workspace.materials" :readonly="!canWrite" />
            <FieldDescription v-if="!sourcesCurrent">{{ i18n.t('learningSpaceSourcesChanged') }}</FieldDescription>
          </FieldGroup>
        </fieldset>
      </CardContent>
    </Card>
    <WorkspaceNotice v-if="message" tone="error" :text="i18n.t(message)" />
    <div v-if="canWrite || canPublish" class="flex flex-wrap items-center gap-2 rounded-lg border bg-background p-3">
      <Button v-if="canWrite" type="submit" :disabled="busy || !dirty || !valid"><Spinner v-if="busy" aria-hidden="true" />{{ i18n.t('managerSaveDraft') }}</Button>
      <Button v-if="canPublish && draft.revision !== null && draft.publishedRevision !== draft.revision" variant="outline" type="button"
        :disabled="busy || dirty || !sourcesCurrent" @click="setStatus('publish')">{{ i18n.t('learningSpacePublish') }}</Button>
      <ConfirmAction v-if="canPublish && draft.publishedRevision !== null" :title="i18n.t('learningSpaceWithdraw')" :target="draft.title"
        :description="i18n.t('learningSpaceWithdrawEffect')" :confirm-label="i18n.t('learningSpaceWithdraw')" destructive :busy="busy"
        :error="message && i18n.t(message)" @confirm="done => setStatus('withdraw', done)">
        <Button variant="ghost" type="button" :disabled="busy || dirty">{{ i18n.t('learningSpaceWithdraw') }}</Button>
      </ConfirmAction>
      <span class="text-sm text-muted-foreground" role="status">{{ i18n.t(dirty ? 'contentUnsavedChanges' : 'contentAllSaved') }}</span>
    </div>
  </form>
</template>
