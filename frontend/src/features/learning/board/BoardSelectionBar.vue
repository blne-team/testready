<script setup lang="ts">
import { computed } from 'vue'
import { Pencil, Trash2 } from '@lucide/vue'
import { domainIcons as domain } from '@/ui/domainIcons'
import { boardColors, type BoardColor, type BoardItem } from '@testready/shared'
import { NativeSelect, NativeSelectOption } from '@/ui/components/native-select'
import { useI18nStore } from '@/i18n/store'
import { textLanguage } from '../objects/language'
import BoardButton from './BoardButton.vue'
import { isWorded } from './useBoardItems'

/**
 * What the learner can do with the board's selection, under the board: name what is selected, edit the words or the
 * colour of one of their items, remove their selected items, open the sections a selected object cites (`cites` of them)
 * beside the board, and what the page adds (`actions`, such as asking the tutor about the selection). A selection of the
 * lesson's objects is named by its first object.
 */
const props = defineProps<{
  /** Everything selected: the learner's items and the lesson's objects. */
  count: number
  /** The learner's selected items, which they can change. */
  items: readonly BoardItem[]
  /** The name of the first selected object of the lesson, if any. */
  lessonLabel?: string
  lang?: string
  /** Whether the learner may change their items now. */
  editable: boolean
  /** How many sections the one selected object cites. */
  cites: number
}>()
const emit = defineEmits<{ edit: [item: BoardItem]; color: [item: BoardItem, color: BoardColor]; remove: []; cite: [index: number] }>()
defineSlots<{ actions?: () => unknown }>()
const i18n = useI18nStore()
const single = computed(() => props.count === 1 ? props.items[0] : undefined)
const color = computed(() => single.value && 'color' in single.value ? single.value.color : undefined)
</script>

<template>
  <div class="flex shrink-0 flex-wrap items-center gap-1 border-t bg-background px-2 py-1" role="group" :aria-label="i18n.t('boardItemsSelected', { n: count })">
    <span v-if="lessonLabel" class="min-w-0 max-w-64 truncate px-1 text-sm text-muted-foreground" v-bind="textLanguage(lang)">{{ lessonLabel }}</span>
    <template v-if="editable && single">
      <BoardButton v-if="isWorded(single)" :label="i18n.t('boardLabel')" @click="emit('edit', single)"><Pencil aria-hidden="true" /></BoardButton>
      <NativeSelect v-if="color" class="h-8 py-1 pointer-coarse:h-11" :aria-label="i18n.t('boardColor')" :model-value="color"
        @update:model-value="value => emit('color', single!, value as BoardColor)">
        <NativeSelectOption v-for="option in boardColors" :key="option" :value="option">{{ i18n.t(`boardColor_${option}`) }}</NativeSelectOption>
      </NativeSelect>
    </template>
    <BoardButton v-for="index in cites" :key="index" :label="cites > 1 ? i18n.t('citationSourceNumber', { n: index }) : i18n.t('citationSource')"
      @click="emit('cite', index - 1)"><domain.material aria-hidden="true" /></BoardButton>
    <BoardButton v-if="items.length" :label="i18n.t('boardRemoveSelected')" :disabled="!editable" @click="emit('remove')"><Trash2 aria-hidden="true" /></BoardButton>
    <slot name="actions" />
  </div>
</template>
