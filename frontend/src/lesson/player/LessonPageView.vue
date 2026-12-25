<script setup lang="ts">
import { computed, nextTick, useTemplateRef, watch } from 'vue'
import { useActiveLesson } from './useLessonPlayback'
import { boardComponents, boxedKind, lessonPageRatio, type LearnerLesson, type LessonBoardState } from '@testready/shared'
import BoardObjectView from '../objects/BoardObjectView.vue'
import { objectLabel } from '../objects/objectLabel'
import LessonGrip from './LessonGrip.vue'
import { revealOnPage } from './reveal'
import { drawing } from '../objects/drawing'

/**
 * One page of a lesson. Regions keep the author's 16:10 layout when the page is wide enough (a frame on the board) and
 * stack in reading order when it is not (a phone). Objects are drawn in as their step adds them,
 * at once or as the narration names them (`stage`: until then they hold their place, unseen), and carry the marks
 * steps give them, on the whole object or on its named parts (a formula's tagged terms, a figure's elements, an image's parts). Clicking an object selects it, to ask the
 * tutor about it; each object also has its own toggle for the keyboard and screen readers. What a control lets the learner
 * move by hand has a surface to take hold of (`LessonGrip`), but for a picture of the page.
 *
 * Nothing leaves its page: on the 16:10 page a flow region, and an object's box in a figure, scroll what outgrows them
 * (a question's feedback, long words), and what a step adds scrolls into view there, so the page keeps its size on the
 * board and nothing of it spills under what lies below.
 */
const props = defineProps<{
  page: LearnerLesson['pages'][number]
  board: LessonBoardState
  /** The board's selection, which may hold objects of this page. */
  selected: readonly string[]
  mediaUrl?: (media: string) => string
}>()
const emit = defineEmits<{ select: [id: string, multiple: boolean] }>()
/** A figure part's marks, as wide at any size: its outline at the stroke width, its glow wide and translucent (`drawing.mark`). */
const [markOutline, markGlow, markGlowOpacity] = [`${drawing.width}px`, `${drawing.mark.glow}px`, drawing.mark.glowOpacity]
const root = useTemplateRef<HTMLElement>('root')

const { frame, stage, focus, still, setQuantity } = useActiveLesson()
/** What the page holds: the board as the step leaves it, and what the step has yet to take off it. */
const visible = computed(() => new Set([...props.board.visible, ...stage.value.staying]))
const fresh = computed(() => new Set(props.board.fresh))
/** The objects of this page that its step points at, while it does: the others step back. */
const pointed = computed(() => {
  const ids = focus.value?.filter(id => props.page.objects.some(item => item.id === id))
  return ids?.length ? new Set(ids) : undefined
})
const pageRatio = String(lessonPageRatio)
/** No marks on an object or its parts: one value, so an unmarked object keeps its props from step to step. */
const unmarked: readonly string[] = []
const noParts: Readonly<Record<string, string>> = {}
/** The classes of the marks on tagged parts of an object's formulas, by part name. */
function partClasses(marks: LessonBoardState['marks'][string]) {
  if (!marks.some(mark => mark.part)) return noParts
  const parts: Record<string, string> = {}
  for (const { mark, part } of marks) if (part) parts[part] = [parts[part], `lesson-part-${mark}`].filter(Boolean).join(' ')
  return parts
}
/** Each object's name, for its toggle: read once per page, not on every step. */
const labels = computed(() => new Map(props.page.objects.map(item => [item.id, objectLabel(item)])))

const regions = computed(() => props.page.regions.map(region => ({
  ...region,
  style: {
    '--x': `${region.box.x}%`, '--y': `${region.box.y}%`, '--w': `${region.box.width}%`, '--h': `${region.box.height}%`,
    '--ratio': `${region.box.width * lessonPageRatio} / ${region.box.height}`, '--span': region.box.width / 100,
  },
  objects: props.page.objects.filter(item => item.region === region.id && visible.value.has(item.id)).map(item => {
    const marks = stage.value.marks[item.id] ?? []
    return {
      item,
      style: item.box ? { '--x': `${item.box.x}%`, '--y': `${item.box.y}%`, '--w': `${item.box.width}%`, '--h': `${item.box.height}%` } : undefined,
      /** A boxed object's words scroll inside its box; a drawing draws inside it. */
      contained: !!item.box && !boxedKind(item.kind),
      marks: marks.some(mark => !mark.part) ? marks.filter(mark => !mark.part).map(mark => `lesson-mark-${mark.mark}`) : unmarked,
      waiting: stage.value.waiting.has(item.id), parts: partClasses(marks), present: frame.value.presentation(item.id), grips: still ? [] : frame.value.grips(item.id),
      /** Steps back while the step points elsewhere: words as far as they can still be read, and what is drawn further. */
      back: !pointed.value || pointed.value.has(item.id) ? undefined
        : ['content', 'activity'].includes(boardComponents[item.kind].family) ? 'lesson-back lesson-back-words' : 'lesson-back',
    }
  }),
})))

/** What the step has added so far. */
const added = computed(() => props.board.fresh.filter(id => !stage.value.waiting.has(id)))
// What a step adds comes into view where its region scrolls, as it appears.
watch([() => props.board, added], ([board, shown], [boardBefore, before]) => nextTick(() => {
  for (const id of board === boardBefore ? shown.filter(id => !before.includes(id)) : shown) {
    const element = root.value?.querySelector(`[data-object-id="${CSS.escape(id)}"]`)
    if (element) revealOnPage(element)
  }
}))

// What a step points at comes into view where its region or, on a phone, its page scrolls.
watch(pointed, ids => ids && nextTick(() => {
  const [first] = ids
  const element = root.value?.querySelector(`[data-object-id="${CSS.escape(first!)}"]`)
  if (element) revealOnPage(element)
}))

/** Selects an object the learner clicks, unless they clicked one of its controls. */
function pick(event: MouseEvent, id: string) {
  if ((event.target as Element).closest('button, a, input, textarea, select, label')) return
  emit('select', id, event.shiftKey)
}
</script>

<template>
  <section ref="root" class="lesson-page relative rounded-xl bg-board text-board-foreground shadow-sm">
    <div class="lesson-regions">
      <div v-for="region in regions" :key="region.id" class="lesson-region" :class="`lesson-region-${region.kind}`" :style="region.style"
        :data-scrolls="region.kind === 'flow' || undefined">
        <div v-for="{ item, style, contained, waiting, marks, parts, present, grips, back } in region.objects" :key="item.id" :data-object-id="item.id"
          class="lesson-object" :data-motion="present ? true : undefined" :class="[{ 'lesson-held': grips.length }, back, style ? 'lesson-placed' : 'relative', marks, { 'lesson-waiting': waiting, 'lesson-fresh': !present && !waiting && fresh.has(item.id), 'lesson-selected': selected.includes(item.id) }]"
          :style="style" @click="pick($event, item.id)">
          <BoardObjectView :class="{ 'size-full': style, 'lesson-contained': contained }" :data-scrolls="contained || undefined" :item="item" :parts="parts" :present="present"
            :media-url="mediaUrl" :quantities="frame.quantities" :set-quantity="still ? undefined : setQuantity" />
          <!-- An object's toggle is read by screen readers, and shows its name just above the object while the keyboard is on it. -->
          <button type="button" :aria-pressed="selected.includes(item.id)" @click.stop="emit('select', item.id, $event.shiftKey)"
            class="sr-only rounded-md bg-board-panel text-xs text-board-foreground focus-visible:not-sr-only focus-visible:absolute focus-visible:start-0
              focus-visible:bottom-[calc(100%+0.25rem)] focus-visible:z-1 focus-visible:max-w-full focus-visible:truncate focus-visible:px-[0.5em]
              focus-visible:py-[0.1em] focus-visible:outline-none">
            {{ labels.get(item.id) }}
          </button>
        </div>
        <template v-for="{ item, style, waiting, present, grips } in region.objects" :key="item.id">
          <LessonGrip v-if="present && grips.length && !waiting" :style="style" class="lesson-placed" :grips="grips" :present="present" @select="pick($event, item.id)" />
        </template>
      </div>
    </div>
  </section>
</template>

<style scoped>
/*
 * Board type, in the app's typeface (formulas keep KaTeX's own): sizes are percentages of the page's width (`cqi` of the
 * page), so a page scales as one picture. A figure region is its own container, and its text keeps the same share of the
 * figure when a narrow page stacks and resizes it, never smaller than stays readable.
 */
.lesson-page {
  container: lesson-page / inline-size; --lesson-heading: 3.1; --lesson-body: 1.75; --lesson-label: 1.7;
  font-family: var(--font-sans);
}
/* The board type of the page's objects: fixed sizes while the page stacks, shares of the page once it keeps its layout. */
@container lesson-page (min-width: 40rem) {
  .lesson-regions :deep(.lesson-heading) { font-size: calc(var(--lesson-heading) * 1cqi); }
  .lesson-regions :deep(.lesson-body) { font-size: calc(var(--lesson-body) * 1cqi); }
  .lesson-regions :deep(.lesson-label) { font-size: calc(var(--lesson-label) * 1cqi); }
}
.lesson-region-figure:has(> [data-motion]) { overflow: clip; overflow-clip-margin: 0.75rem; }
.lesson-region-figure { container: lesson-figure / inline-size; }
.lesson-region-figure :deep(.lesson-heading) { font-size: max(1.1rem, calc(var(--lesson-heading) * 1cqi / var(--span))); }
.lesson-region-figure :deep(.lesson-body) { font-size: max(0.8rem, calc(var(--lesson-body) * 1cqi / var(--span))); }
.lesson-region-figure :deep(.lesson-label) { font-size: max(0.75rem, calc(var(--lesson-label) * 1cqi / var(--span))); }
.lesson-regions { display: flex; flex-direction: column; gap: 1.5rem; padding: 1.25rem; }
.lesson-region { position: relative; }
.lesson-region-figure { aspect-ratio: var(--ratio); }
.lesson-region-flow { display: flex; flex-direction: column; gap: 1rem; }
.lesson-region-flow > .lesson-object { flex-shrink: 0; }
.lesson-placed { position: absolute; left: var(--x); top: var(--y); width: var(--w); height: var(--h); }
@container lesson-page (min-width: 40rem) {
  .lesson-regions { position: relative; display: block; aspect-ratio: v-bind(pageRatio); padding: 0; }
  .lesson-region { position: absolute; left: var(--x); top: var(--y); width: var(--w); height: var(--h); }
  .lesson-region-figure { aspect-ratio: auto; }
  /*
   * A flow region scrolls what outgrows it. Its scrollport reaches a mark's width past the region on every side, so a
   * circled object at its edge is not cut off, while its content keeps the region's box.
   */
  .lesson-region-flow {
    gap: 1.8cqi; overflow-y: auto; overscroll-behavior: contain; scrollbar-width: thin;
    --reach: 0.75rem; left: calc(var(--x) - var(--reach)); top: calc(var(--y) - var(--reach));
    width: calc(var(--w) + 2 * var(--reach)); height: calc(var(--h) + 2 * var(--reach)); padding: var(--reach);
  }
}
/* A boxed object's words stay in its box and scroll there when they outgrow it. */
.lesson-contained { overflow-y: auto; overscroll-behavior: contain; scrollbar-width: thin; }

.lesson-object { border-radius: 0.375rem; outline-offset: 0.25rem; transition: opacity 0.3s ease-out, filter 0.3s ease-out; }
.lesson-object:has(> button:focus-visible), .lesson-selected { outline: 2px solid var(--board-blue); }
/* What the learner can take hold of has a soft light around it. */
.lesson-held { filter: drop-shadow(0 0 0.3rem color-mix(in srgb, var(--board-blue) 75%, transparent)); }
/* What a step does not point at steps back, and its words can still be read. */
.lesson-back { opacity: 0.45; filter: saturate(0.4); }
.lesson-back-words { opacity: 0.78; }
@media (prefers-contrast: more) { .lesson-back { opacity: 0.8; } }
/* An object the step has yet to add holds its place, out of sight and of the reading order. */
.lesson-waiting { visibility: hidden; }
.lesson-fresh { animation: lesson-write 0.8s ease-out backwards; }
@keyframes lesson-write { from { clip-path: inset(0 100% 0 0); opacity: 0.3; } }

.lesson-mark-underline { background: linear-gradient(var(--board-accent), var(--board-accent)) no-repeat 0 100% / 100% 3px; animation: lesson-underline 0.6s ease-out backwards; }
@keyframes lesson-underline { from { background-size: 0 3px; } }
.lesson-mark-highlight { background-color: color-mix(in srgb, var(--board-accent) 22%, transparent); }
.lesson-mark-circle::after {
  content: ''; position: absolute; inset: -0.5rem -0.75rem; border: 2px solid var(--board-accent); border-radius: 50%; pointer-events: none;
  animation: lesson-circle 0.6s ease-out backwards;
}
@keyframes lesson-circle { from { opacity: 0; transform: scale(1.15); } }
.lesson-object :deep(.lesson-part-underline) { background: linear-gradient(var(--board-accent), var(--board-accent)) no-repeat 0 100% / 100% 2px; }
.lesson-object :deep(.lesson-part-highlight) { background-color: color-mix(in srgb, var(--board-accent) 30%, transparent); border-radius: 0.15em; }
.lesson-object :deep(.lesson-part-circle) { border-radius: 50%; box-shadow: 0 0 0 2px var(--board-accent); padding: 0 0.15em; }
/* A figure's marked part: copies of its shapes in the accent, a glow under it or an outline over it, as wide at any size. */
.lesson-object :deep(:is(.illustration-glow, .illustration-outline)),
.lesson-object :deep(:is(.illustration-glow, .illustration-outline) *) {
  fill: none; stroke: var(--board-accent); stroke-dasharray: none; stroke-linecap: round; stroke-linejoin: round;
  vector-effect: non-scaling-stroke; pointer-events: none;
}
.lesson-object :deep(.illustration-glow), .lesson-object :deep(.illustration-glow *) { stroke-width: v-bind(markGlow); stroke-opacity: v-bind(markGlowOpacity); }
.lesson-object :deep(.illustration-outline), .lesson-object :deep(.illustration-outline *) { stroke-width: v-bind(markOutline); }
@media (prefers-reduced-motion: reduce) {
  .lesson-fresh, .lesson-mark-underline, .lesson-mark-circle::after { animation: none; }
  .lesson-object { transition: none; }
}
</style>
