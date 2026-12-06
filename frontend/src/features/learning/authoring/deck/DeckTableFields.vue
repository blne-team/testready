<script setup lang="ts">
import { Plus, Trash2 } from '@lucide/vue'
import { deckLimits } from '@testready/shared'
import { useI18nStore } from '@/i18n/store'
import { Button } from '@/ui/components/button'
import type { Layout } from '../../deck/slideContext'
import DeckTextField from './DeckTextField.vue'
import DeckErrors from './DeckErrors.vue'
import { removeFocus } from './deckFields'

const props = defineProps<{ slide: Layout<'table'> }>()
const i18n = useI18nStore()

function addColumn() {
  props.slide.header.push('')
  for (const row of props.slide.rows) row.push('')
}

function deleteColumn(index: number) {
  props.slide.header.splice(index, 1)
  for (const row of props.slide.rows) row.splice(index, 1)
}

function deleteRow(index: number) {
  props.slide.rows.splice(index, 1)
  removeFocus(props.slide, 'row', index)
}
</script>

<template>
  <fieldset class="grid min-w-0 gap-3 rounded-lg border p-3">
    <legend class="px-1 text-sm font-semibold">{{ i18n.t('deckLayoutTable') }}</legend>
    <div v-for="(_, column) in slide.header" :key="column" class="grid grid-cols-[1fr_auto] items-end gap-2">
      <DeckTextField v-model="slide.header[column]!" :label="i18n.t('deckNumbered', { label: i18n.t('deckColumn'), n: column + 1 })"
        :max="deckLimits.cellChars" :path="`header.${column}`" />
      <Button type="button" size="icon-sm" variant="ghost" :disabled="slide.header.length <= 2" :aria-label="i18n.t('canvasDelete')"
        @click="deleteColumn(column)"><Trash2 aria-hidden="true" /></Button>
    </div>
    <DeckErrors path="header" />
    <Button type="button" size="sm" variant="outline" class="justify-self-start" :disabled="slide.header.length >= deckLimits.tableColumns" @click="addColumn">
      <Plus aria-hidden="true" />{{ i18n.t('deckAddColumn') }}
    </Button>
    <fieldset v-for="(row, index) in slide.rows" :key="index" class="grid min-w-0 gap-2 rounded-md border p-2">
      <legend class="px-1 text-sm font-medium">{{ i18n.t('deckNumbered', { label: i18n.t('deckRow'), n: index + 1 }) }}</legend>
      <div class="grid gap-2 sm:grid-cols-2">
        <DeckTextField v-for="(_, column) in row" :key="column" v-model="row[column]!"
          :label="slide.header[column] || i18n.t('deckNumbered', { label: i18n.t('deckColumn'), n: column + 1 })"
          :max="deckLimits.cellChars" :path="`rows.${index}.${column}`" />
      </div>
      <DeckErrors :path="`rows.${index}`" />
      <Button type="button" size="icon-sm" variant="ghost" class="justify-self-end" :disabled="slide.rows.length <= 1" :aria-label="i18n.t('canvasDelete')"
        @click="deleteRow(index)"><Trash2 aria-hidden="true" /></Button>
    </fieldset>
    <DeckErrors path="rows" />
    <Button type="button" size="sm" variant="outline" class="justify-self-start" :disabled="slide.rows.length >= deckLimits.tableRows"
      @click="slide.rows.push(slide.header.map(() => ''))"><Plus aria-hidden="true" />{{ i18n.t('deckAddRow') }}</Button>
  </fieldset>
</template>
