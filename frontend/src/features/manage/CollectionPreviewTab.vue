<script setup lang="ts">
import { computed, onMounted, ref, useId, watch } from 'vue'
import { toast } from 'vue-sonner'
import {
  collectionPreviewLimits, type CollectionPreview, type LearnerGroup, type ManagedCollection,
  type PreviewChoice, type PreviewItem, type PreviewItemKind, type SelectedPreviewChoice,
} from '@testready/shared'
import { contentApi } from '@/app/contentApi'
import { usePagedList } from '@/app/paging'
import { useDraft } from '@/app/useDraft'
import { useRequestTask } from '@/app/useRequestTask'
import { useI18nStore } from '@/i18n/store'
import { Badge } from '@/ui/components/badge'
import { Button } from '@/ui/components/button'
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/ui/components/card'
import { Checkbox } from '@/ui/components/checkbox'
import { Field, FieldDescription, FieldGroup, FieldLabel, FieldLegend, FieldSet } from '@/ui/components/field'
import { Textarea } from '@/ui/components/textarea'
import { Spinner } from '@/ui/components/spinner'
import DiscardChangesGuard from '@/ui/DiscardChangesGuard.vue'
import LoadingState from '@/ui/LoadingState.vue'
import { domainIcons as domain } from '@/ui/domainIcons'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import { managerApi } from './api'
import { previewKindLabels } from './auditEvents'

/**
 * A collection's free preview: the learner groups whose members read part of the collection without joining its audience,
 * and the practice sets, exams, study materials and staff learning modules they read. Staff who edit the audience change
 * it; others read it. Saving writes the whole preview at the collection's revision.
 */
const props = defineProps<{
  collection: ManagedCollection; groups: readonly LearnerGroup[]; canEdit: boolean; refresh: (signal: AbortSignal) => Promise<void>
}>()
const emit = defineEmits<{ change: [collection: ManagedCollection] }>()
const i18n = useI18nStore()
const id = useId()
const { busy, message, failure, run } = useRequestTask()

const saved = ref<CollectionPreview>()
const selected = ref<SelectedPreviewChoice[]>([])
const chosenLearning = ref<string | null>(null)
const choicesTask = useRequestTask()
const browse = (kind: PreviewItemKind) => usePagedList('choices',
  (cursor, signal) => managerApi.previewChoices(props.collection.id, kind, kind === 'module' ? chosenLearning.value : null, cursor, signal),
  { task: choicesTask })
const practices = browse('practice_set')
const exams = browse('exam')
const materials = browse('material')
const learnings = usePagedList('learnings', (cursor, signal) => contentApi.collectionLearnings(props.collection.id, cursor, signal),
  { task: choicesTask })
const modules = browse('module')
const { rows: learningRows, cursor: learningCursor } = learnings
const { busy: browsing, message: browseError } = choicesTask

watch(chosenLearning, learning => {
  if (learning) {
    choicesTask.cancel()
    modules.show({ choices: [], nextCursor: null })
    void modules.load()
  }
})

const itemKey = (kind: PreviewItemKind, itemId: string) => `${kind}:${itemId}`
const itemOf = (key: string): PreviewItem => {
  const [kind, itemId] = key.split(':') as [PreviewItemKind, string]
  return { kind, id: itemId }
}

/**
 * The preview as its form edits it: the chosen groups and the ticked items (each as `kind:id`), each list in one order,
 * and the note preview members read on the collection's paid content.
 */
const { draft, dirty, reset } = useDraft(() => ({
  groupIds: [...saved.value?.groupIds ?? []].sort(),
  items: (saved.value?.items ?? []).map(item => itemKey(item.kind, item.id)).sort(),
  paidNote: saved.value?.paidNote ?? '',
}))
const conflict = computed(() => failure.value?.status === 409)

/** Only staff who see every preview group may change the preview, as for a collection's audience. */
const editable = computed(() => props.canEdit && saved.value?.groupIds !== null)
const tooMany = computed(() => draft.value.groupIds.length > collectionPreviewLimits.groups || draft.value.items.length > collectionPreviewLimits.items)

const sections = [
  { kind: 'practice_set', icon: domain.practiceSet, list: practices },
  { kind: 'exam', icon: domain.exam, list: exams },
  { kind: 'material', icon: domain.material, list: materials },
  { kind: 'module', icon: domain.learning, list: modules },
] as const

function offered(kind: PreviewItemKind, choices: readonly PreviewChoice[]) {
  const items = new Map(selected.value.filter(choice => choice.kind === kind).map(choice => [choice.id, choice as PreviewChoice]))
  for (const choice of choices) items.set(choice.id, choice)
  return [...items.values()]
}

function toggleItem(kind: PreviewItemKind, choice: PreviewChoice, checked: boolean | 'indeterminate') {
  if (checked === true && !selected.value.some(item => item.id === choice.id && item.kind === kind)) {
    selected.value.push({ ...choice, kind })
  }
  toggle('items', itemKey(kind, choice.id), checked)
}

function toggle(list: 'groupIds' | 'items', value: string, checked: boolean | 'indeterminate') {
  const rest = draft.value[list].filter(item => item !== value)
  draft.value[list] = (checked === true ? [...rest, value] : rest).sort()
}

async function read(signal: AbortSignal) {
  const result = await managerApi.collectionPreview(props.collection.id, signal)
  if (signal.aborted) return
  selected.value = result.selected
  saved.value = result.preview
  reset()
}

const load = () => run(read, 'requestLoadFailed')

/** After a conflict: the collection and its preview as saved now replace the draft. */
function reload() {
  return run(async signal => {
    await props.refresh(signal)
    if (!signal.aborted) await read(signal)
  }, 'requestLoadFailed')
}

function save() {
  if (!editable.value || !dirty.value || tooMany.value) return
  const { groupIds, items, paidNote } = draft.value
  return run(async signal => {
    const result = await managerApi.saveCollectionPreview(props.collection.id, { groupIds, items: items.map(itemOf), paidNote: paidNote.trim() }, props.collection.revision, signal)
    if (signal.aborted) return
    saved.value = result.preview
    reset()
    emit('change', result.collection)
    toast.success(i18n.t('managerSaved'))
  }, 'commonSaveError')
}

onMounted(load)
</script>

<template>
  <Card class="max-w-3xl">
    <DiscardChangesGuard :dirty="dirty" />
    <form class="contents" novalidate @submit.prevent="save">
      <CardHeader>
        <CardTitle>{{ i18n.t('collectionPreview') }}</CardTitle>
        <CardDescription>{{ i18n.t('collectionPreviewHint') }}</CardDescription>
      </CardHeader>
      <CardContent class="grid gap-4">
        <template v-if="!saved">
          <WorkspaceNotice v-if="message" tone="error" :text="i18n.t(message)">
            <Button variant="outline" size="sm" type="button" :disabled="busy" @click="load()">{{ i18n.t('commonRetry') }}</Button>
          </WorkspaceNotice>
          <LoadingState v-else />
        </template>
        <template v-else>
          <WorkspaceNotice v-if="collection.status !== 'published'" :text="i18n.t('collectionPreviewInactive')" />
          <WorkspaceNotice v-if="saved.groupIds === null" :text="i18n.t('collectionPreviewGroupsHidden')" />
          <p v-else-if="!canEdit" class="text-sm text-muted-foreground">{{ i18n.t('collectionPreviewReadOnly') }}</p>
          <fieldset class="min-w-0" :disabled="busy || !editable">
            <FieldGroup>
              <FieldSet v-if="saved.groupIds !== null">
                <FieldLegend variant="label" class="flex items-center gap-2">
                  <domain.group class="size-4 text-muted-foreground" aria-hidden="true" />{{ i18n.t('collectionPreviewGroups') }}
                </FieldLegend>
                <FieldDescription>{{ i18n.t(groups.length ? 'collectionPreviewGroupsHint' : 'collectionPreviewNoGroups') }}</FieldDescription>
                <div v-if="groups.length" class="grid gap-3 sm:grid-cols-2">
                  <Field v-for="group in groups" :key="group.id" orientation="horizontal">
                    <Checkbox :id="`${id}-group-${group.id}`" :model-value="draft.groupIds.includes(group.id)"
                      @update:model-value="checked => toggle('groupIds', group.id, checked)" />
                    <FieldLabel :for="`${id}-group-${group.id}`" class="min-w-0 font-normal wrap-break-word"><bdi>{{ group.name }}</bdi></FieldLabel>
                  </Field>
                </div>
              </FieldSet>

              <FieldSet>
                <FieldLegend variant="label">{{ i18n.t('collectionPreviewItems') }}</FieldLegend>
                <FieldDescription>{{ i18n.t('collectionPreviewItemsHint') }}</FieldDescription>
                <div class="grid gap-6">
                  <FieldSet v-for="section in sections" :key="section.kind" class="gap-3">
                    <FieldLegend variant="label" class="flex items-center gap-2 text-sm">
                      <component :is="section.icon" class="size-4 text-muted-foreground" aria-hidden="true" />
                      {{ i18n.t(section.kind === 'module' ? 'collectionPreviewModules' : previewKindLabels[section.kind]) }}
                    </FieldLegend>
                    <template v-if="section.kind === 'module' && editable">
                      <Button v-if="!learningRows || learningCursor" class="justify-self-start" type="button" variant="outline" size="sm"
                        :disabled="browsing" @click="learningRows ? learnings.more() : learnings.load()">
                        {{ i18n.t(learningRows ? 'savedMore' : 'learningPlural') }}
                      </Button>
                      <div v-if="learningRows?.length" class="flex flex-wrap gap-2">
                        <Button v-for="learning in learningRows" :key="learning.id" type="button" size="sm"
                          :aria-pressed="chosenLearning === learning.id" :variant="chosenLearning === learning.id ? 'secondary' : 'outline'"
                          @click="chosenLearning = learning.id">
                          <span v-bind="i18n.content">{{ learning.title }}</span>
                        </Button>
                      </div>
                    </template>
                    <div class="grid gap-3 sm:grid-cols-2">
                      <Field v-for="choice in offered(section.kind, section.list.rows.value ?? [])" :key="choice.id" orientation="horizontal">
                        <Checkbox :id="`${id}-${section.kind}-${choice.id}`" :model-value="draft.items.includes(itemKey(section.kind, choice.id))"
                          @update:model-value="checked => toggleItem(section.kind, choice, checked)" />
                        <FieldLabel :for="`${id}-${section.kind}-${choice.id}`" class="min-w-0 flex-wrap font-normal wrap-anywhere">
                          <span v-bind="i18n.content">{{ choice.title }}</span>
                          <Badge v-if="!choice.published" variant="outline" class="text-muted-foreground">{{ i18n.t('managerDraft') }}</Badge>
                        </FieldLabel>
                      </Field>
                    </div>
                    <FieldDescription v-if="section.list.rows.value?.length === 0 && !browsing">
                      {{ i18n.t(section.kind === 'module' ? 'collectionPreviewNoModules' : 'collectionPreviewNone') }}
                    </FieldDescription>
                    <Button v-if="editable && (section.kind !== 'module' || chosenLearning) && (!section.list.rows.value || section.list.cursor.value || browseError)"
                      class="justify-self-start" type="button" variant="outline" size="sm" :disabled="browsing"
                      @click="section.list.cursor.value ? section.list.more() : section.list.load()">
                      {{ i18n.t(section.list.cursor.value ? 'savedMore' : previewKindLabels[section.kind]) }}
                    </Button>
                  </FieldSet>
                </div>
                <LoadingState v-if="browsing" />
                <WorkspaceNotice v-if="browseError" :text="i18n.t(browseError)" tone="error" />
              </FieldSet>
              <Field>
                <FieldLabel :for="id + '-paid-note'">{{ i18n.t('collectionPaidNote') }}</FieldLabel>
                <Textarea :id="id + '-paid-note'" v-model="draft.paidNote" rows="3" :maxlength="collectionPreviewLimits.paidNoteChars"
                  :aria-describedby="id + '-paid-note-hint'" />
                <FieldDescription :id="id + '-paid-note-hint'">{{ i18n.t('collectionPaidNoteHint') }}</FieldDescription>
              </Field>
            </FieldGroup>
          </fieldset>
          <WorkspaceNotice v-if="tooMany" tone="error"
            :text="i18n.t('collectionPreviewTooMany', {
              groups: i18n.t('collectionPreviewGroupLimit', collectionPreviewLimits.groups), items: i18n.t('collectionPreviewItemLimit', collectionPreviewLimits.items) })" />
          <WorkspaceNotice v-if="message" tone="error" :text="i18n.t(message)">
            <Button v-if="conflict" variant="outline" size="sm" type="button" :disabled="busy" @click="reload">{{ i18n.t('commonReload') }}</Button>
          </WorkspaceNotice>
        </template>
      </CardContent>
      <CardFooter v-if="editable && saved" class="flex flex-wrap gap-2 border-t">
        <Button type="submit" :disabled="busy || !dirty || tooMany"><Spinner v-if="busy" aria-hidden="true" />{{ i18n.t('collectionPreviewSave') }}</Button>
        <Button v-if="dirty" variant="ghost" type="button" :disabled="busy" @click="reset">{{ i18n.t('commonDiscardChanges') }}</Button>
      </CardFooter>
    </form>
  </Card>
</template>
