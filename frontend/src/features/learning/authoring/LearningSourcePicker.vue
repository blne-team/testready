<script setup lang="ts">
import { computed, ref, useId } from 'vue'
import { Link2, X } from '@lucide/vue'
import { learningLimits, type MaterialReference, type LearningWorkspace } from '@testready/shared'
import { useI18nStore } from '@/i18n/store'
import { Button } from '@/ui/components/button'
import { Field, FieldDescription, FieldLabel, FieldLegend, FieldSet } from '@/ui/components/field'
import { Item, ItemActions, ItemContent, ItemGroup, ItemTitle } from '@/ui/components/item'
import { NativeSelect, NativeSelectOption } from '@/ui/components/native-select'

/** Links sections of published study materials to a learning or lecture, pinned to the material's published revision. */
const props = defineProps<{ materials: LearningWorkspace['materials']; readonly?: boolean }>()
const references = defineModel<MaterialReference[]>({ required: true })
const i18n = useI18nStore()
const id = useId()
const materialId = ref('')
const sectionId = ref('')
const material = computed(() => props.materials.find(item => item.id === materialId.value))
const canAdd = computed(() => !!material.value?.sections.some(section => section.id === sectionId.value) &&
  references.value.length < learningLimits.references &&
  !references.value.some(ref => ref.materialId === materialId.value && ref.sectionId === sectionId.value))

function source(ref: MaterialReference) {
  return props.materials.find(item => item.id === ref.materialId && item.revision === ref.revision)
}

function referenceLabel(ref: MaterialReference) {
  const item = source(ref)
  if (!item) return i18n.t('lectureReferenceChanged')
  const locator = item.sections.find(section => section.id === ref.sectionId)?.locator
  return [item.title, item.edition, locator].filter(Boolean).join(' · ')
}

function addReference() {
  if (!material.value || !canAdd.value) return
  references.value = [...references.value, { materialId: material.value.id, revision: material.value.revision, sectionId: sectionId.value }]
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
          <ItemTitle v-bind="i18n.content" class="w-full wrap-break-word font-normal" :class="{ 'text-destructive': !source(reference) }">{{ referenceLabel(reference) }}</ItemTitle>
        </ItemContent>
        <ItemActions v-if="!readonly">
          <Button variant="ghost" size="icon-sm" type="button" :aria-label="i18n.t('lectureRemoveReference', { source: referenceLabel(reference) })"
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
        <NativeSelect :id="id + '-section'" v-model="sectionId" :disabled="!material">
          <NativeSelectOption value="">{{ i18n.t('lectureChooseSection') }}</NativeSelectOption>
          <NativeSelectOption v-for="(section, index) in material?.sections" :key="section.id" :value="section.id" :lang="i18n.contentLocale">
            {{ section.locator || i18n.t('materialSectionNumber', { n: index + 1 }) }}
          </NativeSelectOption>
        </NativeSelect>
      </Field>
      <Button class="justify-self-start" variant="outline" type="button" :disabled="!canAdd" @click="addReference"><Link2 aria-hidden="true" />{{ i18n.t('lectureAddReference') }}</Button>
    </div>
  </FieldSet>
</template>
