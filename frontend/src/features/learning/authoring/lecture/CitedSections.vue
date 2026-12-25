<script setup lang="ts">
import { computed, ref, useId } from 'vue'
import { X } from '@lucide/vue'
import { learningLimits, type LearningWorkspace, type MaterialReference } from '@testready/shared'
import { useI18nStore } from '@/i18n/store'
import MovingList from '@/ui/lists/MovingList.vue'
import { Button } from '@/ui/components/button'
import { Field, FieldDescription, FieldLabel, FieldLegend, FieldSet } from '@/ui/components/field'
import { NativeSelect, NativeSelectOption } from '@/ui/components/native-select'
import SectionChoice from './SectionChoice.vue'

/**
 * The sections of the course's published materials that a learning or lecture draws on, each at the material's published
 * revision: those it has, and the sections of a material chosen from the list.
 */
const props = defineProps<{ workspace: LearningWorkspace; readonly?: boolean }>()
const references = defineModel<MaterialReference[]>({ required: true })
const i18n = useI18nStore()
const id = useId()
const chosen = ref('')
const material = computed(() => props.workspace.materials.find(({ id }) => id === chosen.value))
/** Sections cited here and not saved yet: the learning does not name them until it is read again. */
const added = ref<LearningWorkspace['cited']>([])

const isAt = (reference: MaterialReference) => (other: MaterialReference) => other.materialId === reference.materialId && other.sectionId === reference.sectionId
/** The name of a cited section; none when its material was published again without it. */
function nameOf(reference: MaterialReference) {
  const of = props.workspace.materials.find(({ id, revision }) => id === reference.materialId && revision === reference.revision)
  const section = of && [...props.workspace.cited, ...added.value].find(entry => isAt(reference)(entry) && entry.revision === reference.revision)
  return section && [of.title, section.locator].filter(Boolean).join(' · ')
}
function cite(section: { id: string; locator: string }, cited: boolean) {
  const reference = { materialId: material.value!.id, revision: material.value!.revision, sectionId: section.id }
  const others = references.value.filter(entry => !isAt(reference)(entry))
  references.value = cited ? [...others, reference] : others
  if (cited && !nameOf(reference)) added.value = [...added.value, { ...reference, locator: section.locator }]
}
</script>

<template>
  <FieldSet class="min-w-0">
    <FieldLegend variant="label">{{ i18n.t('lectureReferences') }}</FieldLegend>
    <FieldDescription>{{ i18n.t(workspace.materials.length ? 'lectureReferencesHint' : 'lectureReferencesNone') }}</FieldDescription>
    <MovingList v-if="references.length" class="rounded-lg border">
      <li v-for="reference in references" :key="reference.materialId + reference.sectionId" class="flex min-h-11 items-center gap-2 py-1 ps-3 pe-1 text-sm">
        <span class="min-w-0 flex-1 wrap-anywhere" :class="!nameOf(reference) && 'text-destructive'"><bdi v-if="nameOf(reference)" v-bind="i18n.content">{{ nameOf(reference) }}</bdi><template v-else>{{ i18n.t('lectureReferenceChanged') }}</template></span>
        <Button v-if="!readonly" type="button" variant="ghost" size="icon-sm" class="pointer-coarse:size-11" :aria-label="i18n.t('lectureRemoveReference', { source: nameOf(reference) ?? i18n.t('lectureReferenceChanged') })"
          @click="references = references.filter(entry => entry !== reference)"><X aria-hidden="true" /></Button>
      </li>
    </MovingList>
    <template v-if="!readonly && workspace.materials.length">
      <Field class="[&_[data-slot=native-select-wrapper]]:w-full">
        <FieldLabel :for="id">{{ i18n.t('citeFrom') }}</FieldLabel>
        <NativeSelect :id="id" v-model="chosen">
          <NativeSelectOption value="">{{ i18n.t('lectureChooseMaterial') }}</NativeSelectOption>
          <NativeSelectOption v-for="item in workspace.materials" :key="item.id" :value="item.id" :lang="i18n.contentLocale">{{ [item.title, item.edition].filter(Boolean).join(' · ') }}</NativeSelectOption>
        </NativeSelect>
      </Field>
      <SectionChoice v-if="material" :key="`${material.id}:${material.revision}`" :learning-id="workspace.learning.id" :material="material" :full="references.length >= learningLimits.references"
        :cited="references.filter(({ materialId, revision }) => materialId === material!.id && revision === material!.revision).map(({ sectionId }) => sectionId)" @cite="cite" />
    </template>
  </FieldSet>
</template>
