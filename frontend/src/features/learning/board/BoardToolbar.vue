<script setup lang="ts">
import { Eraser, Hand, Highlighter, ImagePlus, Maximize, Minus, MousePointer2, PenLine, Plus, Redo2, Shapes, StickyNote, Undo2 } from '@lucide/vue'
import { storedImageAccept } from '@/ui/image'
import { Button } from '@/ui/components/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/ui/components/dropdown-menu'
import { Separator } from '@/ui/components/separator'
import { ToggleGroup, ToggleGroupItem } from '@/ui/components/toggle-group'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/ui/components/tooltip'
import { useI18nStore } from '@/i18n/store'
import type { TextKey } from '@/i18n/messages'
import FilePicker from '@/ui/FilePicker.vue'
import BoardButton from './BoardButton.vue'
import { itemLabels } from './itemLabels'
import type { BoardTool } from './board-map'
import type { ToolKind } from './useBoardItems'

/**
 * The board's tools in one row: Select, Pan, the pen, the highlighter and the eraser; undo and redo; a note, a shape or an
 * image to add; what the page adds (`tools`); and at the end the save status and the zoom controls.
 */
defineProps<{ ready: boolean; readonly?: boolean; canUndo: boolean; canRedo: boolean; uploading: boolean; status: TextKey }>()
const mode = defineModel<BoardTool>('mode', { required: true })
const emit = defineEmits<{ undo: []; redo: []; add: [kind: ToolKind]; image: [file: File]; zoom: [direction: 'in' | 'out']; fit: [] }>()
defineSlots<{ tools?: () => unknown }>()
const i18n = useI18nStore()
const tools = [
  { key: 'select', label: 'boardSelect', icon: MousePointer2 },
  { key: 'pan', label: 'boardPan', icon: Hand },
  { key: 'pen', label: 'boardPen', icon: PenLine },
  { key: 'highlighter', label: 'boardHighlighter', icon: Highlighter },
  { key: 'eraser', label: 'boardEraser', icon: Eraser },
] as const satisfies readonly { key: BoardTool; label: TextKey; icon: unknown }[]
/** Tools that change the board, which wait until it can be saved. */
const changingTools: readonly BoardTool[] = ['pen', 'highlighter', 'eraser']
const shapes = ['text', 'rectangle', 'ellipse', 'line', 'arrow'] as const

</script>

<template>
  <div class="flex shrink-0 flex-wrap items-center gap-1 border-b bg-background px-2 py-1" role="toolbar" :aria-label="i18n.t('boardTools')">
    <ToggleGroup type="single" size="sm" :model-value="mode" @update:model-value="value => { if (value) mode = value as BoardTool }">
      <Tooltip v-for="entry in tools" :key="entry.key">
        <TooltipTrigger as-child>
          <ToggleGroupItem :value="entry.key" :aria-label="i18n.t(entry.label)" :disabled="changingTools.includes(entry.key) && !ready"
            class="pointer-coarse:h-11 pointer-coarse:min-w-11">
            <component :is="entry.icon" aria-hidden="true" />
          </ToggleGroupItem>
        </TooltipTrigger>
        <TooltipContent>{{ i18n.t(entry.label) }}</TooltipContent>
      </Tooltip>
    </ToggleGroup>
    <BoardButton :label="i18n.t('boardUndo')" :disabled="!ready || !canUndo" @click="emit('undo')"><Undo2 aria-hidden="true" /></BoardButton>
    <BoardButton :label="i18n.t('boardRedo')" :disabled="!ready || !canRedo" @click="emit('redo')"><Redo2 aria-hidden="true" /></BoardButton>
    <Separator orientation="vertical" class="mx-1 data-[orientation=vertical]:h-5" />
    <BoardButton :label="i18n.t('boardAddNote')" :disabled="!ready" @click="emit('add', 'note')"><StickyNote aria-hidden="true" /></BoardButton>
    <DropdownMenu>
      <Tooltip>
        <TooltipTrigger as-child>
          <DropdownMenuTrigger as-child>
            <Button variant="ghost" size="icon-sm" class="pointer-coarse:size-11" :aria-label="i18n.t('boardAddShape')" :disabled="!ready"><Shapes aria-hidden="true" /></Button>
          </DropdownMenuTrigger>
        </TooltipTrigger>
        <TooltipContent>{{ i18n.t('boardAddShape') }}</TooltipContent>
      </Tooltip>
      <DropdownMenuContent align="start">
        <DropdownMenuItem v-for="kind in shapes" :key="kind" @select="emit('add', kind)">{{ i18n.t(itemLabels[kind]) }}</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
    <template v-if="!readonly">
      <FilePicker v-slot="{ open }" :accept="storedImageAccept" @select="file => emit('image', file)">
        <BoardButton :label="i18n.t('boardAddImage')" :disabled="!ready || uploading" @click="open"><ImagePlus aria-hidden="true" /></BoardButton>
      </FilePicker>
    </template>
    <slot name="tools" />
    <div class="ms-auto flex items-center gap-1">
      <span class="px-1 text-xs text-muted-foreground sm:hidden" aria-live="polite">{{ i18n.t(status) }}</span>
      <BoardButton :label="i18n.t('boardZoomOut')" class="max-sm:hidden" @click="emit('zoom', 'out')"><Minus aria-hidden="true" /></BoardButton>
      <BoardButton :label="i18n.t('boardZoomIn')" class="max-sm:hidden" @click="emit('zoom', 'in')"><Plus aria-hidden="true" /></BoardButton>
      <BoardButton :label="i18n.t('boardFit')" @click="emit('fit')"><Maximize aria-hidden="true" /></BoardButton>
    </div>
  </div>
</template>
