<script setup lang="ts">
import { computed, ref } from 'vue'
import { findLocale, lessonLimits, type LessonReference, type LessonWorkspace } from '@testready/shared'
import { useI18nStore } from '@/i18n/store'

const props = defineProps<{ materials: LessonWorkspace['materials'] }>()
const references = defineModel<LessonReference[]>({ required: true })
const i18n = useI18nStore()
const materialId = ref('')
const sectionId = ref('')
const material = computed(() => props.materials.find(item => item.id === materialId.value))
const canAdd = computed(() => material.value?.sections.some(section => section.id === sectionId.value) &&
  references.value.length < lessonLimits.references &&
  !references.value.some(ref => ref.materialId === materialId.value && ref.sectionId === sectionId.value))

function referenceLabel(ref: LessonReference) {
  const source = props.materials.find(item => item.id === ref.materialId && item.revision === ref.revision)
  if (!source) return i18n.t('lessonReferenceChanged')
  const locator = source.sections.find(section => section.id === ref.sectionId)?.locator
  return [source.title, source.edition, locator].filter(Boolean).join(' · ')
}

function addReference() {
  if (!material.value || !canAdd.value) return
  references.value = [...references.value, { materialId: material.value.id, revision: material.value.revision, sectionId: sectionId.value }]
  sectionId.value = ''
}
</script>

<template>
  <div class="workspace-stack min-w-0 grid-cols-1">
    <h3 class="font-semibold">{{ i18n.t('lessonReferences') }}</h3>
    <ul v-if="references.length" class="workspace-result-list">
      <li v-for="(reference, index) in references" :key="reference.materialId + reference.sectionId"
        class="flex items-center justify-between gap-2 px-2 py-1">
        <span class="min-w-0 wrap-break-word">{{ referenceLabel(reference) }}</span>
        <button type="button" class="btn-text" @click="references = references.filter((_, position) => position !== index)">
          {{ i18n.t('lessonRemove') }}
        </button>
      </li>
    </ul>
    <div class="grid min-w-0 items-end gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto]">
      <label class="grid min-w-0 grid-cols-1 gap-1 text-sm">
        {{ i18n.t('materialLibrary') }}
        <select v-model="materialId" class="input-outlined min-w-0 max-w-full" @change="sectionId = ''">
          <option value="">{{ i18n.t('lessonChooseMaterial') }}</option>
          <option v-for="source in materials" :key="source.id" :value="source.id">
            {{ [source.title, source.edition, findLocale(source.locale)?.nativeName].filter(Boolean).join(' · ') }}
          </option>
        </select>
      </label>
      <label class="grid min-w-0 grid-cols-1 gap-1 text-sm">
        {{ i18n.t('materialLocator') }}
        <select v-model="sectionId" class="input-outlined min-w-0 max-w-full" :disabled="!material">
          <option value="">{{ i18n.t('lessonChooseSection') }}</option>
          <option v-for="(section, index) in material?.sections" :key="section.id" :value="section.id">
            {{ section.locator || i18n.t('materialSectionNumber', { n: index + 1 }) }}
          </option>
        </select>
      </label>
      <button type="button" class="btn-outlined" :disabled="!canAdd" @click="addReference">{{ i18n.t('lessonAddReference') }}</button>
    </div>
  </div>
</template>
