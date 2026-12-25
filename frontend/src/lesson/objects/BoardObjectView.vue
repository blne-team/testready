<script setup lang="ts">
import { computed, useTemplateRef } from 'vue'
import { Info, KeyRound, TriangleAlert } from '@lucide/vue'
import { boardComponents, type BoardObject, type FigurePose, type ObjectLayerKind, type LearnerObject, type Quantities } from '@testready/shared'
import MarkdownText from '@/ui/text/MarkdownText.vue'
import BoardAnimation from './BoardAnimation.vue'
import BoardIllustration from './BoardIllustration'
import BoardImage from './BoardImage.vue'
import { figureStyle } from './presentation'
import BoardControl from './BoardControl.vue'
import BoardModel from './BoardModel.vue'
import BoardPlot from './BoardPlot.vue'
import BoardQuestion from './BoardQuestion.vue'
import BoardReadout from './BoardReadout.vue'
import BoardShape from './BoardShape.vue'
import { boardTone } from './boardTone'
import type { DrawingKind } from './drawing'
import { itemText, useFittedText } from './useFittedText'
import { textLanguage } from './language'
import { useLessonMacros } from './lessonMath'

/**
 * One object of a board, as a lesson page or the board layer shows it: the one view of every kind but a document viewer
 * and a taught page (which the board draws with their own controls). Words are real HTML text, drawings SVG, plots SVG
 * drawn by function-plot, and images HTML images. A board item
 * passes its `size`: its words then shrink to fit its box, and its drawing is drawn at that size.
 */
const props = withDefaults(defineProps<{
  /** A board item, or an object of a lesson's page as learners get it. */
  item: Extract<BoardObject<'board'>, { kind: ObjectLayerKind }> | LearnerObject<'page'>
  /** Sample the component's pose inside its stable placement. */
  present?: () => FigurePose
  /** On a lesson page, the quantities a plot draws by, and how the learner sets one by a point they drag. */
  quantities?: () => Quantities
  setQuantity?: (name: string, value: number) => boolean
  mediaUrl?: (media: string) => string
  size?: { width: number; height: number }
  /**
   * Classes for its named parts (a formula's tagged terms, a figure's elements, an image's parts), by part name: the marks
   * a lesson's steps put on them.
   */
  parts?: Readonly<Record<string, string>>
}>(), { size: undefined, parts: undefined })
const pose = computed(() => props.present?.())
const style = computed(() => figureStyle(pose.value))
const calloutIcon = { note: Info, key: KeyRound, warning: TriangleAlert } as const
const macros = useLessonMacros()

const drawn = computed(() => boardComponents[props.item.kind].family === 'drawing' ? props.item as Extract<BoardObject, { kind: DrawingKind }> : undefined)
const host = useTemplateRef<HTMLElement>('host')
const note = useTemplateRef<HTMLElement>('note')
/** A board item's words shrink to fit its box: a note's inside its padding, a text's or label's inside the item. */
const worded = computed(() => !!props.size && (props.item.kind === 'note' || props.item.kind === 'text' || props.item.kind === 'label'))
useFittedText(host, () => props.item.kind === 'note' ? note.value : host.value,
  () => worded.value ? props.item.kind === 'label' ? itemText.label : itemText.body : undefined,
  [() => 'text' in props.item && props.item.text, () => props.size?.width, () => props.size?.height, worded])
const notePadding = `${itemText.notePadding}px`
</script>

<template>
  <div ref="host" :style="style" v-bind="textLanguage(item.lang)" :class="{ 'board-fitted': worded }">
    <h2 v-if="item.kind === 'heading'" class="lesson-heading font-semibold leading-tight text-board-foreground"><MarkdownText inline :text="item.text" :macros="macros" :parts="parts" /></h2>
    <MarkdownText v-else-if="item.kind === 'text'" class="lesson-body" :class="boardTone[item.color]" :text="item.text" :macros="macros" :parts="parts" />
    <span v-else-if="item.kind === 'label'" class="lesson-label block font-medium" :class="boardTone[item.color]">{{ item.text }}</span>
    <div v-else-if="item.kind === 'callout'" class="lesson-body flex gap-[0.6em] rounded-lg border px-[0.9em] py-[0.7em]"
      :class="item.tone === 'warning' ? 'border-board-red/60 bg-board-red/10' : item.tone === 'key' ? 'border-board-accent/60 bg-board-accent/10' : 'border-board-line bg-board-panel'">
      <component :is="calloutIcon[item.tone]" class="mt-[0.25em] size-[1.1em] shrink-0" :class="item.tone === 'warning' ? 'text-board-red' : 'text-board-accent'" aria-hidden="true" />
      <MarkdownText :text="item.text" :macros="macros" :parts="parts" />
    </div>
    <div v-else-if="item.kind === 'note'" ref="note" class="board-note lesson-body size-full overflow-hidden rounded-md border shadow-sm" :class="boardTone[item.color]">
      <MarkdownText :text="item.text" :macros="macros" :parts="parts" />
    </div>
    <BoardShape v-else-if="drawn" :shape="drawn" :size="size" :trace="pose?.trace" />
    <BoardIllustration v-else-if="item.kind === 'illustration'" :item="item" :marks="parts" />
    <BoardModel v-else-if="item.kind === 'model'" :item="item" :marks="parts" class="lesson-label" />
    <BoardPlot v-else-if="item.kind === 'plot'" class="lesson-label" :plot="item" :quantities="quantities" :set-quantity="setQuantity" />
    <BoardImage v-else-if="item.kind === 'image' && mediaUrl" :item="item" :src="mediaUrl(item.media)" :parts="parts" />
    <BoardAnimation v-else-if="item.kind === 'animation' && mediaUrl" class="size-full" :item="item" :src="mediaUrl(item.media)" :playhead="pose?.value" />
    <BoardControl v-else-if="item.kind === 'control' || item.kind === 'scenario'" :item="item" class="lesson-body" />
    <BoardReadout v-else-if="item.kind === 'readout'" :item="item" class="lesson-body" />
    <BoardQuestion v-else-if="item.kind === 'question'" :id="item.id" class="lesson-body" :item="item.item" :parts="parts" />
  </div>
</template>

<style scoped>
/* Board type at its fixed sizes; a lesson page wide enough to keep its layout scales it with the page (`LessonPageView`). */
.lesson-heading { font-size: 1.35rem; }
.lesson-body { font-size: 1rem; }
.lesson-label { font-size: 0.95rem; }
/* A table in an object's words is ruled and headed in the board's colours, not the app surface's. */
.lesson-body :deep(th) { background-color: var(--board-panel); }
.lesson-body :deep(th),
.lesson-body :deep(td) { border-color: var(--board-line); }
/* A board item's words take the size that fits its box, and stay inside it. */
.board-fitted { overflow: hidden; }
.board-fitted .lesson-body, .board-fitted .lesson-label { font-size: var(--fitted-size, 1rem); }
/* A note is a card tinted with its colour, on whichever surface it lies. */
.board-note {
  padding: v-bind(notePadding);
  background: color-mix(in srgb, currentColor 22%, var(--board));
  border-color: color-mix(in srgb, currentColor 40%, transparent);
}
</style>
