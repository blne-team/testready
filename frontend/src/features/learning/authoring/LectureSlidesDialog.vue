<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type { LearningWorkspace } from '@testready/shared'
import { useI18nStore } from '@/i18n/store'
import { Button } from '@/ui/components/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/ui/components/dialog'
import { Field, FieldLabel } from '@/ui/components/field'
import { Input } from '@/ui/components/input'
import { NativeSelect, NativeSelectOption } from '@/ui/components/native-select'
import type { SlideLocation } from '../canvas/slide-decks'

/** Chooses a material's document and the page a slides player on the lecture canvas opens at. */
const props = defineProps<{ materials: LearningWorkspace['materials'] }>()
const open = defineModel<boolean>('open', { required: true })
const emit = defineEmits<{ show: [location: SlideLocation, title: string] }>()
const i18n = useI18nStore()
const documents = computed(() => props.materials.filter(material => material.document))
const materialId = ref('')
const page = ref(1)
const material = computed(() => documents.value.find(entry => entry.id === materialId.value))
const valid = computed(() => Number.isInteger(page.value) && page.value >= 1 && page.value <= (material.value?.document?.pages ?? 0))

watch(open, shown => {
  if (!shown) return
  materialId.value = documents.value[0]?.id ?? ''
  page.value = 1
})

function show() {
  if (material.value && valid.value) emit('show', { materialId: material.value.id, revision: material.value.revision, page: page.value }, material.value.title)
}
</script>

<template>
  <Dialog v-model:open="open">
    <DialogContent>
      <DialogHeader>
        <DialogTitle>{{ i18n.t('canvasShowSlides') }}</DialogTitle>
        <DialogDescription>{{ i18n.t(documents.length ? 'lectureSlidesPick' : 'lectureSlidesEmpty') }}</DialogDescription>
      </DialogHeader>
      <form v-if="documents.length" class="grid gap-4" @submit.prevent="show">
        <Field>
          <FieldLabel for="lecture-slides-material">{{ i18n.t('lectureChooseMaterial') }}</FieldLabel>
          <NativeSelect id="lecture-slides-material" v-model="materialId" @change="page = 1" v-bind="i18n.content">
            <NativeSelectOption v-for="entry in documents" :key="entry.id" :value="entry.id">{{ entry.title }}</NativeSelectOption>
          </NativeSelect>
        </Field>
        <Field>
          <FieldLabel for="lecture-slides-page">{{ i18n.t('lectureSlidesOpeningPage') }}</FieldLabel>
          <Input id="lecture-slides-page" v-model.number="page" type="number" required min="1" :max="material?.document?.pages" />
        </Field>
        <DialogFooter><Button type="submit" :disabled="!valid">{{ i18n.t('canvasShowSlides') }}</Button></DialogFooter>
      </form>
    </DialogContent>
  </Dialog>
</template>
