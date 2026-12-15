<script setup lang="ts">
import { computed, ref, useId, watch } from 'vue'
import { Link2, X } from '@lucide/vue'
import { learningLimits, type MaterialReference, type MaterialSectionPage } from '@testready/shared'
import { useRequestTask } from '@/app/useRequestTask'
import { useI18nStore } from '@/i18n/store'
import { Button } from '@/ui/components/button'
import { Field, FieldDescription, FieldLabel, FieldLegend, FieldSet } from '@/ui/components/field'
import { Item, ItemActions, ItemContent, ItemGroup, ItemTitle } from '@/ui/components/item'
import { NativeSelect, NativeSelectOption } from '@/ui/components/native-select'
import WorkspaceNotice from '@/ui/WorkspaceNotice.vue'
import { referenceLabel } from '../sourceLabel'
import { authoring } from './api'
import { useAuthoringWorkspace } from './context'

/**
 * Links sections of published study materials to a learning or lecture, pinned to the material's published revision.
 * Choosing a material lists its sections; a section added is named among the workspace's cited sections from then on.
 */
defineProps<{ readonly?: boolean }>()
const references = defineModel<MaterialReference[]>({ required: true })
const workspace = useAuthoringWorkspace()
const materials = computed(() => workspace.value.materials)
const i18n = useI18nStore()
const id = useId()
const materialId = ref('')
const sectionId = ref('')
const sections = ref<MaterialSectionPage['sections']>([])
const { busy, message, run, cancel } = useRequestTask()
const material = computed(() => materials.value.find(item => item.id === materialId.value))
const section = computed(() => sections.value.find(entry => entry.id === sectionId.value))
const canAdd = computed(() => !!material.value && !!section.value && references.value.length < learningLimits.references &&
  !references.value.some(ref => ref.materialId === materialId.value && ref.sectionId === sectionId.value))

const label = (reference: MaterialReference) => referenceLabel(workspace.value, reference) ?? i18n.t('lectureReferenceChanged')

/** Lists the chosen material's sections, page by page, in place of a listing under way for another. */
const loadSections = () => {
  const chosen = material.value
  cancel()
  sections.value = []
  message.value = null
  if (chosen) void run(async signal => {
    const listed = await authoring.materialSections(workspace.value.learning.id, chosen.id, chosen.revision, signal)
    if (!signal.aborted) sections.value = listed
  }, 'lectureSectionsLoadError')
}
watch(materialId, loadSections)

function addReference() {
  if (!material.value || !section.value || !canAdd.value) return
  const reference = { materialId: material.value.id, revision: material.value.revision, sectionId: section.value.id }
  references.value = [...references.value, reference]
  if (!referenceLabel(workspace.value, reference)) {
    workspace.value = { ...workspace.value, cited: [...workspace.value.cited, { ...reference, locator: section.value.locator }] }
  }
  sectionId.value = ''
}
</script>

<template>
  <FieldSet>
    <FieldLegend variant="label">{{ i18n.t('lectureReferences') }}</FieldLegend>
    <FieldDescription>{{ i18n.t(materials.length ? 'lectureReferencesHint' : 'lectureReferencesNone') }}</FieldDescription>
    <ItemGroup v-if="references.length" class="rounded-md border">
      <Item v-for="(reference, index) in references" :key="reference.materialId + reference.sectionId" size="sm">
        <ItemContent class="min-w-0">
          <ItemTitle v-bind="i18n.content" class="w-full wrap-break-word font-normal" :class="{ 'text-destructive': !referenceLabel(workspace, reference) }">{{ label(reference) }}</ItemTitle>
        </ItemContent>
        <ItemActions v-if="!readonly">
          <Button variant="ghost" size="icon-sm" type="button" :aria-label="i18n.t('lectureRemoveReference', { source: label(reference) })"
            @click="references = references.filter((_, position) => position !== index)">
            <X aria-hidden="true" />
          </Button>
        </ItemActions>
      </Item>
    </ItemGroup>
    <div v-if="!readonly && materials.length" class="grid min-w-0 gap-3 [&_[data-slot=native-select-wrapper]]:w-full">
      <Field>
        <FieldLabel :for="id + '-material'">{{ i18n.t('materialLibrary') }}</FieldLabel>
        <NativeSelect :id="id + '-material'" v-model="materialId" @change="sectionId = ''">
          <NativeSelectOption value="">{{ i18n.t('lectureChooseMaterial') }}</NativeSelectOption>
          <NativeSelectOption v-for="item in materials" :key="item.id" :value="item.id" :lang="i18n.contentLocale">
            {{ [item.title, item.edition].filter(Boolean).join(' · ') }}
          </NativeSelectOption>
        </NativeSelect>
      </Field>
      <Field>
        <FieldLabel :for="id + '-section'">{{ i18n.t('materialLocator') }}</FieldLabel>
        <NativeSelect :id="id + '-section'" v-model="sectionId" :disabled="!material || busy">
          <NativeSelectOption value="">{{ i18n.t('lectureChooseSection') }}</NativeSelectOption>
          <NativeSelectOption v-for="(entry, index) in sections" :key="entry.id" :value="entry.id" :lang="i18n.contentLocale">
            {{ entry.locator || i18n.t('materialSectionNumber', { n: index + 1 }) }}
          </NativeSelectOption>
        </NativeSelect>
      </Field>
      <WorkspaceNotice v-if="message" tone="error" :text="i18n.t(message)">
        <Button type="button" size="sm" variant="outline" @click="loadSections">{{ i18n.t('commonRetry') }}</Button>
      </WorkspaceNotice>
      <Button class="justify-self-start" variant="outline" type="button" :disabled="!canAdd" @click="addReference"><Link2 aria-hidden="true" />{{ i18n.t('lectureAddReference') }}</Button>
    </div>
  </FieldSet>
</template>
