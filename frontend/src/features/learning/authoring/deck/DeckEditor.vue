<script setup lang="ts">
import { computed, provide, ref, watch } from 'vue'
import { ChevronDown, ChevronUp, Copy, Plus, Trash2, Volume2 } from '@lucide/vue'
import { deckLimits, lectureDeck, newId, slideVisualKinds, type DeckProblem, type LearningWorkspace, type LectureDeck, type LectureNarration, type MaterialReference, type SlideLayout } from '@testready/shared'
import { useI18nStore } from '@/i18n/store'
import { Button } from '@/ui/components/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/ui/components/dropdown-menu'
import LectureSlidePage from '../../deck/LectureSlidePage.vue'
import type { SlideMedia } from '../../deck/slideContext'
import type { useSlideDecks } from '../../canvas/slide-decks'
import DeckErrors from './DeckErrors.vue'
import DeckSlideFields from './DeckSlideFields.vue'
import QuizSlidePreview from './QuizSlidePreview.vue'
import { deckIssues, layoutLabels, layouts, makeSlide } from './deckFields'
import type { BankQuestions } from '../useBankQuestions'

/**
 * The deck editor: the slide list with thumbnails, the selected slide's live preview and its form. It edits `deck` in
 * place; the lecture editor saves it. With `validate`, the deck's validation messages show beside their fields.
 */
const props = defineProps<{
  deck: LectureDeck; media: SlideMedia; acquire: ReturnType<typeof useSlideDecks>; bank: BankQuestions
  lectureId: string
  materials: LearningWorkspace['materials']; banks: LearningWorkspace['banks']; references: MaterialReference[]
  duration?: number; readonly?: boolean; validate?: boolean
  narration: LectureNarration | null; beat?: number
}>()
const emit = defineEmits<{ busy: [busy: boolean]; playMedia: [] }>()
const selected = defineModel<string>('selected')
const i18n = useI18nStore()
const index = computed(() => props.deck.slides.findIndex(slide => slide.id === selected.value))
const slide = computed(() => props.deck.slides[index.value])
const busy = ref(false)
const locked = computed(() => props.readonly || busy.value)

watch(() => props.deck.slides.map(slide => slide.id), ids => {
  if (!selected.value || !ids.includes(selected.value)) selected.value = ids[0]
}, { immediate: true })

type DeckIssue = Extract<ReturnType<typeof lectureDeck.safeParse>, { success: false }>['error']['issues'][number]
const issues = computed(() => {
  const messages = new Map<string, string[]>()
  if (!props.validate) return messages
  const result = lectureDeck.safeParse(props.deck)
  if (!result.success) for (const issue of result.error.issues) collect(issue)
  return messages

  function collect(issue: DeckIssue, prefix: PropertyKey[] = []) {
    const path = [...prefix, ...issue.path]
    const current = path[0] === 'slides' && typeof path[1] === 'number' ? props.deck.slides[path[1]] : undefined
    if (issue.code === 'invalid_union' && current && 'visual' in current && current.visual && path.at(-1) === 'visual') {
      const branch = slideVisualKinds.indexOf(current.visual.kind)
      const nested = issue.errors[branch]
      if (nested?.length) {
        for (const child of nested) collect(child, path)
        return
      }
    }
    const key = path.join('.')
    const list = messages.get(key) ?? []
    const message = translate(issue)
    if (!list.includes(message)) list.push(message)
    messages.set(key, list)
  }
})

/** A validation issue in the interface language: a deck rule by its kind (`DeckProblem`), a field by its bound. */
function translate(issue: DeckIssue) {
  if (issue.code === 'too_small') {
    if (issue.origin === 'string' && issue.minimum === 1) return i18n.t('deckRequired')
    return i18n.t('deckMinimum', { n: Number(issue.minimum) })
  }
  if (issue.code === 'too_big') return i18n.t('deckMaximum', { n: Number(issue.maximum) })
  const problem = issue.code === 'custom' ? issue.params as DeckProblem | undefined : undefined
  switch (problem?.deck) {
    case 'first_slide_not_title': return i18n.t('deckFirstTitle')
    case 'question_repeated': return i18n.t('deckQuizOnce')
    case 'slide_ids_repeated': return i18n.t('deckSlideIdsRepeated')
    case 'focus_missing': return i18n.t('deckMissingFocus')
    case 'narration_too_long': return i18n.t('deckNarrationChars', { n: problem.chars })
    case 'narration_too_short':
    case 'narration_too_many_words': return i18n.t('deckNarrationWords', { min: deckLimits.minNarrationWords, max: deckLimits.maxNarrationWords })
    case 'diagram_links': return i18n.t('deckDiagramLinks')
    case 'table_row_width': return i18n.t('deckTableWidth')
    default: return i18n.t('managerInvalid')
  }
}

provide(deckIssues, path => issues.value.get(path === 'slides' ? path : `slides.${index.value}${path ? '.' + path : ''}`) ?? [])
const firstIssue = computed(() => {
  const path = [...issues.value.keys()].find(path => /^slides\.\d+/.test(path) && !path.startsWith(`slides.${index.value}.`) && path !== `slides.${index.value}`)
  const position = path && Number(path.split('.')[1])
  return typeof position === 'number' ? props.deck.slides[position]?.id : undefined
})

function add(layout: SlideLayout) {
  const next = makeSlide(layout)
  props.deck.slides.splice(index.value + 1, 0, next)
  selected.value = next.id
}

function duplicate() {
  const current = slide.value
  if (!current) return
  const copy = JSON.parse(JSON.stringify(current)) as typeof current
  copy.id = newId()
  if (copy.layout === 'quiz') copy.question = { slug: '', version: 1, id: '' }
  props.deck.slides.splice(index.value + 1, 0, copy)
  selected.value = copy.id
}

function move(delta: number) {
  const from = index.value
  const to = from + delta
  const other = props.deck.slides[to]
  if (!other || !slide.value) return
  props.deck.slides[to] = slide.value
  props.deck.slides[from] = other
}

function remove() {
  const position = index.value
  props.deck.slides.splice(position, 1)
  selected.value = (props.deck.slides[position] ?? props.deck.slides[position - 1])?.id
}

function imageBusy(value: boolean) {
  busy.value = value
  emit('busy', value)
}
</script>

<template>
  <div class="min-h-0 flex-1 overflow-y-auto bg-muted/40">
    <div class="mx-auto grid w-full max-w-screen-2xl gap-4 p-3 lg:grid-cols-[11rem_minmax(0,1fr)] lg:p-5">
      <aside class="min-w-0 lg:sticky lg:top-0 lg:max-h-[calc(100dvh-10rem)] lg:self-start lg:overflow-y-auto" :aria-label="i18n.t('deckTitle')">
        <div class="sticky top-0 z-10 grid gap-2 bg-muted p-1 lg:bg-transparent">
          <DropdownMenu>
            <DropdownMenuTrigger as-child>
              <Button size="sm" variant="outline" class="bg-background" :disabled="locked || deck.slides.length >= deckLimits.slides">
                <Plus aria-hidden="true" />{{ i18n.t('deckAddSlide') }}
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start">
              <DropdownMenuItem v-for="layout in layouts" :key="layout" @select="add(layout)">{{ i18n.t(layoutLabels[layout]) }}</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          <DeckErrors path="slides" />
          <Button v-if="firstIssue" variant="outline" size="sm" class="bg-background" @click="selected = firstIssue">{{ i18n.t('deckFindIssue') }}</Button>
        </div>
        <ol class="flex gap-2 overflow-x-auto p-1 lg:grid lg:grid-cols-1 lg:overflow-visible">
          <li v-for="(entry, position) in deck.slides" :key="entry.id" class="w-36 min-w-0 shrink-0 lg:w-auto">
            <Button variant="outline" class="h-auto w-full min-w-0 flex-col items-stretch gap-1 p-1.5" :class="{ 'border-primary bg-accent': entry.id === selected }"
              :aria-current="entry.id === selected ? 'true' : undefined" :disabled="busy" @click="selected = entry.id">
              <LectureSlidePage :slide="entry" :number="position + 1" :total="deck.slides.length" :media="media" :acquire="acquire" thumbnail
                class="pointer-events-none rounded-sm border">
                <template v-if="entry.layout === 'quiz'" #quiz><QuizSlidePreview :question="entry.question" :bank="bank" /></template>
              </LectureSlidePage>
              <span class="flex min-w-0 gap-1 text-start text-xs font-medium">
                <span class="text-muted-foreground tabular-nums">{{ position + 1 }}.</span>
                <span class="truncate" v-bind="i18n.content">{{ entry.title || i18n.t(layoutLabels[entry.layout]) }}</span>
                <span v-if="narration?.[entry.id]" class="ms-auto shrink-0 text-muted-foreground" :title="i18n.t('lectureNarrationPreparedSlide')">
                  <Volume2 class="size-3.5" aria-hidden="true" /><span class="sr-only">{{ i18n.t('lectureNarrationPreparedSlide') }}</span>
                </span>
              </span>
            </Button>
          </li>
        </ol>
      </aside>
      <div v-if="slide" class="grid min-w-0 items-start gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(20rem,26rem)]">
        <section class="min-w-0 overflow-hidden rounded-lg border bg-background xl:sticky xl:top-0" :aria-label="i18n.t('deckPreview')">
          <div class="flex items-center justify-between gap-2 border-b px-3 py-1">
            <h2 class="text-sm font-semibold">{{ i18n.t(layoutLabels[slide.layout]) }}</h2>
            <div class="flex items-center gap-1">
              <Button variant="ghost" size="icon-sm" :disabled="locked || index <= 1" :aria-label="i18n.t('deckMoveEarlier')" :title="i18n.t('deckMoveEarlier')" @click="move(-1)"><ChevronUp aria-hidden="true" /></Button>
              <Button variant="ghost" size="icon-sm" :disabled="locked || index === 0 || index + 1 >= deck.slides.length" :aria-label="i18n.t('deckMoveLater')" :title="i18n.t('deckMoveLater')" @click="move(1)"><ChevronDown aria-hidden="true" /></Button>
              <Button variant="ghost" size="icon-sm" :disabled="locked || deck.slides.length >= deckLimits.slides" :aria-label="i18n.t('deckDuplicate')" :title="i18n.t('deckDuplicate')" @click="duplicate"><Copy aria-hidden="true" /></Button>
              <Button variant="ghost" size="icon-sm" :disabled="locked || (index === 0 && deck.slides.length > 1)" :aria-label="i18n.t('deckDeleteSlide')" :title="i18n.t('deckDeleteSlide')" @click="remove"><Trash2 aria-hidden="true" /></Button>
            </div>
          </div>
          <LectureSlidePage :key="slide.id" :slide="slide" :number="index + 1" :total="deck.slides.length" :media="media" :acquire="acquire"
            :beat="beat" @play-media="emit('playMedia')">
            <template v-if="slide.layout === 'quiz'" #quiz><QuizSlidePreview :question="slide.question" :bank="bank" /></template>
          </LectureSlidePage>
          <slot name="narration" :slide="slide" />
        </section>
        <fieldset class="min-w-0 rounded-lg border bg-background p-3" :disabled="locked">
          <DeckErrors path="" />
          <DeckSlideFields :key="slide.id" :slide="slide" :lecture-id="lectureId" :bank="bank" :materials="materials" :banks="banks"
            :references="references" :duration="duration" @busy="imageBusy" />
        </fieldset>
      </div>
    </div>
  </div>
</template>
