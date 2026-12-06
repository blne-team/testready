<script setup lang="ts">
import { computed, nextTick, onMounted, provide, ref, watch } from 'vue'
import { slidePage, type LectureSlide } from '@testready/shared'
import { useEventListener, useMutationObserver, useResizeObserver } from '@vueuse/core'
import { useI18nStore } from '@/i18n/store'
import SlidePart from './SlidePart.vue'
import TitleSlide from './layouts/TitleSlide.vue'
import ConceptSlide from './layouts/ConceptSlide.vue'
import FormulaSlide from './layouts/FormulaSlide.vue'
import ExampleSlide from './layouts/ExampleSlide.vue'
import CompareSlide from './layouts/CompareSlide.vue'
import TableSlide from './layouts/TableSlide.vue'
import VisualSlide from './layouts/VisualSlide.vue'
import QuizSlide from './layouts/QuizSlide.vue'
import SummarySlide from './layouts/SummarySlide.vue'
import { slideContext, slideType, type SlideMedia } from './slideContext'
import type { useSlideDecks } from '../canvas/slide-decks'
import './slides.css'

/**
 * One slide, drawn on its fixed design page and scaled to fit the box that shows it: the player, the reader, the editor's
 * preview and its thumbnails all use this renderer. The body text starts at the design size and steps down only as far
 * as the slide's content needs to fit the page.
 */
const props = defineProps<{
  slide: LectureSlide
  number: number
  total: number
  media: SlideMedia
  acquire: ReturnType<typeof useSlideDecks>
  /** The narration beat being presented; elements of later beats stay hidden. Undefined shows every element. */
  beat?: number
  /** In a narrow box, reflow the slide as a page at readable text sizes instead of scaling it down. */
  reader?: boolean
  thumbnail?: boolean
}>()
const emit = defineEmits<{ playMedia: [] }>()
const i18n = useI18nStore()
const frame = ref<HTMLElement>()
const content = ref<HTMLElement>()
const scale = ref(0)
const frameWidth = ref(0)
/** A reader narrower than a slide comfortably scales to reflows the slide as a page. */
const reflow = computed(() => props.reader && frameWidth.value > 0 && frameWidth.value < slideType.reflowBelow)
const typeSize = ref<number>(slideType.maxBody)
const width = `${slidePage.width}px`
const height = `${slidePage.height}px`
const scaleTransform = computed(() => `scale(${scale.value})`)
const designType = computed(() => `${typeSize.value}px`)
const sources = computed(() => [...new Set(props.slide.sources.flatMap(source => props.media.sourceLabel(source) ?? []))])
const firstBeat = computed(() => {
  const first = new Map<string, number>()
  props.slide.narration.forEach(({ focus }, index) => {
    if (focus && !first.has(focus)) first.set(focus, index)
  })
  return first
})

provide(slideContext, {
  media: () => props.media,
  acquire: props.acquire,
  playMedia: () => emit('playMedia'),
  focus(element) {
    const beat = props.beat
    if (beat === undefined) return
    if ((firstBeat.value.get(element) ?? -1) > beat) return 'hidden'
    if (props.slide.narration[beat]?.focus === element) return 'active'
  },
})

useResizeObserver(frame, ([entry]) => {
  const box = entry?.contentRect
  if (!box?.width) return
  frameWidth.value = box.width
  if (!box.height) return
  scale.value = Math.min(box.width / slidePage.width, box.height / slidePage.height)
})

const overflows = (body: HTMLElement) => body.scrollHeight > body.clientHeight + 1 || body.scrollWidth > body.clientWidth + 1
let measuring = 0
let fitting = false
/**
 * Finds the largest body size, from the design's largest down to its smallest, at which the content fits the page: a
 * sparse slide reads large and a full one steps down. In a reflowed page the text keeps the reader's size.
 */
async function fitText() {
  const run = ++measuring
  fitting = true
  try {
    let low: number = slideType.minBody
    let high: number = 'visual' in props.slide && props.slide.visual ? slideType.maxBodyWithVisual : slideType.maxBody
    typeSize.value = high
    await nextTick()
    const body = content.value
    if (!body || reflow.value || body.clientHeight === 0 || !overflows(body)) return
    while (high - low > 0.5) {
      const middle = (low + high) / 2
      typeSize.value = middle
      await nextTick()
      if (run !== measuring) return
      if (overflows(body)) high = middle
      else low = middle
    }
    typeSize.value = low
  } finally {
    if (run === measuring) fitting = false
  }
}

watch(() => props.slide, fitText, { deep: true, flush: 'post' })
watch(reflow, fitText, { flush: 'post' })
onMounted(fitText)
// Content that grows on the slide, such as a quiz's graded answer or text whose font arrives late, fits again.
const refit = () => { if (!fitting && content.value && overflows(content.value)) void fitText() }
useMutationObserver(content, refit, { childList: true, subtree: true, characterData: true })
useEventListener(document.fonts, 'loadingdone', refit)
</script>

<template>
  <div ref="frame" class="lecture-slide-frame" :class="{ 'lecture-slide-reflow': reflow }">
    <article class="lecture-slide" :class="`lecture-slide-${slide.layout}`" v-bind="i18n.content" :inert="thumbnail">
      <header class="slide-heading">
        <SlidePart as="h2" part="title" :text="slide.title" />
      </header>
      <div ref="content" class="slide-content">
        <TitleSlide v-if="slide.layout === 'title'" :slide="slide" />
        <ConceptSlide v-else-if="slide.layout === 'concept'" :slide="slide" />
        <FormulaSlide v-else-if="slide.layout === 'formula'" :slide="slide" />
        <ExampleSlide v-else-if="slide.layout === 'example'" :slide="slide" />
        <CompareSlide v-else-if="slide.layout === 'compare'" :slide="slide" />
        <TableSlide v-else-if="slide.layout === 'table'" :slide="slide" />
        <VisualSlide v-else-if="slide.layout === 'visual'" :slide="slide" />
        <QuizSlide v-else-if="slide.layout === 'quiz'"><slot name="quiz" /></QuizSlide>
        <SummarySlide v-else :slide="slide" />
      </div>
      <footer class="slide-footer">
        <span>{{ sources.join(' · ') }}</span>
        <span class="tabular-nums" dir="ltr">{{ number }} / {{ total }}</span>
      </footer>
    </article>
  </div>
</template>

<style scoped>
.lecture-slide-frame {
  --slide-body: v-bind(designType);
  --slide-page-width: v-bind(width);
  --slide-page-height: v-bind(height);
  --slide-scale: v-bind(scaleTransform);
}
</style>
