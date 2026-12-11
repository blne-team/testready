<script setup lang="ts">
import { computed, onMounted, ref, useId, type Component } from 'vue'
import { toast } from 'vue-sonner'
import {
  collectionPreviewLimits, type CollectionPreview, type CollectionPreviewChoices, type LearnerGroup, type ManagedCollection,
  type PreviewChoice, type PreviewItem, type PreviewItemKind,
} from '@testready/shared'
import { useRequestTask } from '@/app/useRequestTask'
import { useI18nStore } from '@/i18n/store'
import { Badge } from '@/ui/components/badge'
import { Button } from '@/ui/components/button'
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/ui/components/card'
import { Checkbox } from '@/ui/components/checkbox'
import { Field, FieldDescription, FieldGroup, FieldLabel, FieldLegend, FieldSet } from '@/ui/components/field'
import { Skeleton } from '@/ui/components/skeleton'
import { Spinner } from '@/ui/components/spinner'
import DiscardChangesGuard from '@/ui/DiscardChangesGuard.vue'
import { domainIcons as domain } from '@/ui/domainIcons'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import { manager } from './api'
import { previewKindLabels } from './auditEvents'

/**
 * A collection's free preview: the learner groups whose members read part of the collection without joining its audience,
 * and the practice sets, exams, study materials and staff learning modules they read. Staff who edit the audience change
 * it; others read it. Saving writes the whole preview at the collection's revision.
 */
const props = defineProps<{ collection: ManagedCollection; groups: readonly LearnerGroup[]; canEdit: boolean }>()
const emit = defineEmits<{ change: [collection: ManagedCollection] }>()
const i18n = useI18nStore()
const id = useId()
const { busy, message, run } = useRequestTask()

const saved = ref<CollectionPreview>()
const choices = ref<CollectionPreviewChoices>()
const groupIds = ref<string[]>([])
/** The ticked items, each as `kind:id`. */
const items = ref<string[]>([])

const itemKey = (kind: PreviewItemKind, itemId: string) => `${kind}:${itemId}`
const itemOf = (key: string): PreviewItem => {
  const [kind, itemId] = key.split(':') as [PreviewItemKind, string]
  return { kind, id: itemId }
}

function reset(preview: CollectionPreview) {
  saved.value = preview
  groupIds.value = [...preview.groupIds ?? []]
  items.value = preview.items.map(item => itemKey(item.kind, item.id))
}

/** Only staff who see every preview group may change the preview, as for a collection's audience. */
const editable = computed(() => props.canEdit && saved.value?.groupIds !== null)
const sameMembers = (left: readonly string[], right: readonly string[]) => left.length === right.length && left.every(value => right.includes(value))
const dirty = computed(() => !!saved.value && saved.value.groupIds !== null && (!sameMembers(groupIds.value, saved.value.groupIds)
  || !sameMembers(items.value, saved.value.items.map(item => itemKey(item.kind, item.id)))))
const tooMany = computed(() => groupIds.value.length > collectionPreviewLimits.groups || items.value.length > collectionPreviewLimits.items)

const sections = computed(() => {
  const offered = choices.value
  if (!offered) return []
  const listed: { kind: PreviewItemKind; icon: Component; choices: PreviewChoice[] }[] = [
    { kind: 'practice_set', icon: domain.practiceSet, choices: offered.practiceSets },
    { kind: 'exam', icon: domain.exam, choices: offered.exams },
    { kind: 'material', icon: domain.material, choices: offered.materials },
  ]
  return listed.map(section => ({ ...section, label: previewKindLabels[section.kind] }))
})

function toggle(list: string[], value: string, checked: boolean | 'indeterminate') {
  return checked === true ? [...list.filter(item => item !== value), value] : list.filter(item => item !== value)
}

function load() {
  return run(async signal => {
    const result = await manager(signal).collectionPreview(props.collection.id)
    if (signal.aborted) return
    choices.value = result.choices
    reset(result.preview)
  }, 'requestLoadFailed')
}

function save() {
  if (!editable.value || !dirty.value || tooMany.value) return
  return run(async signal => {
    const result = await manager(signal).saveCollectionPreview(props.collection.id,
      { groupIds: groupIds.value, items: items.value.map(itemOf) }, props.collection.revision)
    if (signal.aborted) return
    reset(result.preview)
    emit('change', result.collection)
    toast.success(i18n.t('managerSaved'))
  }, 'managerUpdateError')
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
        <div v-if="!saved || !choices" class="grid gap-2" role="status" :aria-label="i18n.t('managerLoading')">
          <WorkspaceNotice v-if="message" tone="error" :text="i18n.t(message)">
            <Button variant="outline" size="sm" type="button" :disabled="busy" @click="load()">{{ i18n.t('savedRetry') }}</Button>
          </WorkspaceNotice>
          <template v-else>
            <Skeleton v-for="n in 3" :key="n" class="h-12 w-full" />
          </template>
        </div>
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
                    <Checkbox :id="`${id}-group-${group.id}`" :model-value="groupIds.includes(group.id)"
                      @update:model-value="checked => groupIds = toggle(groupIds, group.id, checked)" />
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
                      <component :is="section.icon" class="size-4 text-muted-foreground" aria-hidden="true" />{{ i18n.t(section.label) }}
                    </FieldLegend>
                    <FieldDescription v-if="!section.choices.length">{{ i18n.t('collectionPreviewNone') }}</FieldDescription>
                    <div v-else class="grid gap-3 sm:grid-cols-2">
                      <Field v-for="choice in section.choices" :key="choice.id" orientation="horizontal">
                        <Checkbox :id="`${id}-${section.kind}-${choice.id}`" :model-value="items.includes(itemKey(section.kind, choice.id))"
                          @update:model-value="checked => items = toggle(items, itemKey(section.kind, choice.id), checked)" />
                        <FieldLabel :for="`${id}-${section.kind}-${choice.id}`" class="min-w-0 flex-wrap font-normal wrap-anywhere">
                          <span v-bind="i18n.content">{{ choice.title }}</span>
                          <Badge v-if="!choice.published" variant="outline" class="text-muted-foreground">{{ i18n.t('managerDraft') }}</Badge>
                        </FieldLabel>
                      </Field>
                    </div>
                  </FieldSet>

                  <FieldSet class="gap-3">
                    <FieldLegend variant="label" class="flex items-center gap-2 text-sm">
                      <domain.learning class="size-4 text-muted-foreground" aria-hidden="true" />{{ i18n.t('collectionPreviewModules') }}
                    </FieldLegend>
                    <FieldDescription v-if="!choices.learnings.length">{{ i18n.t('collectionPreviewNone') }}</FieldDescription>
                    <div v-for="learning in choices.learnings" :key="learning.id" class="grid gap-2 rounded-md border p-3">
                      <p class="flex flex-wrap items-center gap-2 text-sm font-medium wrap-anywhere">
                        <span v-bind="i18n.content">{{ learning.title }}</span>
                        <Badge v-if="!learning.published" variant="outline" class="text-muted-foreground">{{ i18n.t('managerDraft') }}</Badge>
                      </p>
                      <p v-if="!learning.modules.length" class="text-sm text-muted-foreground">{{ i18n.t('collectionPreviewNoModules') }}</p>
                      <Field v-for="module in learning.modules" :key="module.id" orientation="horizontal">
                        <Checkbox :id="`${id}-module-${module.id}`" :model-value="items.includes(itemKey('module', module.id))"
                          @update:model-value="checked => items = toggle(items, itemKey('module', module.id), checked)" />
                        <FieldLabel :for="`${id}-module-${module.id}`" class="min-w-0 flex-wrap font-normal wrap-anywhere">
                          <span v-bind="i18n.content">{{ module.title }}</span>
                          <Badge v-if="!module.published" variant="outline" class="text-muted-foreground">{{ i18n.t('managerDraft') }}</Badge>
                        </FieldLabel>
                      </Field>
                    </div>
                  </FieldSet>
                </div>
              </FieldSet>
            </FieldGroup>
          </fieldset>
          <WorkspaceNotice v-if="tooMany" tone="error"
            :text="i18n.t('collectionPreviewTooMany', { groups: collectionPreviewLimits.groups, items: collectionPreviewLimits.items })" />
          <WorkspaceNotice v-if="message" tone="error" :text="i18n.t(message)" />
        </template>
      </CardContent>
      <CardFooter v-if="editable && saved" class="flex flex-wrap gap-2 border-t">
        <Button type="submit" :disabled="busy || !dirty || tooMany"><Spinner v-if="busy" aria-hidden="true" />{{ i18n.t('collectionPreviewSave') }}</Button>
        <Button v-if="dirty" variant="ghost" type="button" :disabled="busy" @click="reset(saved)">{{ i18n.t('contentDiscard') }}</Button>
      </CardFooter>
    </form>
  </Card>
</template>
