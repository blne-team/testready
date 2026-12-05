<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type { CanvasItem } from '@testready/shared'
import { useI18nStore } from '@/i18n/store'
import { Button } from '@/ui/components/button'
import BoardClipPlayer from './canvas/BoardClipPlayer.vue'
import BoardSlidesPlayer from './canvas/BoardSlidesPlayer.vue'
import { notesAt } from './canvas/notesAt'
import type { useSlideDecks } from './canvas/slide-decks'
import { clipSource, isVideo, pageAt } from './canvas/playerLocation'
import LectureReaderDrawing from './LectureReaderDrawing.vue'
import { readerDiagram } from './reader-diagram'
import type { BoardRecording } from './useLearningCanvas'

type Anchor = NonNullable<CanvasItem['anchor']>
const props = defineProps<{
  items: CanvasItem[]
  visible?: CanvasItem[]
  quizId?: string
  quizContext?: string
  quizStates?: ReadonlyMap<string, boolean | null>
  documentUrl: (document: NonNullable<CanvasItem['document']>) => string
  imageUrl?: (id: string) => string
  recording?: BoardRecording
  slidePages: ReadonlyMap<string, number>
  slideTitle: (item: CanvasItem) => string
  acquireDeck: ReturnType<typeof useSlideDecks>
  notesByPlayer: ReadonlyMap<string, CanvasItem[]>
  canAnnotate: boolean
  canAskSlide: (item: CanvasItem) => boolean
  slideAskBusy?: boolean
}>()
const emit = defineEmits<{
  quiz: [id: string]
  slidePage: [id: string, page: number]
  askSlide: [item: CanvasItem]
  note: [anchor: Anchor]
  mediaInteract: []
}>()
const i18n = useI18nStore()
const reader = ref<HTMLElement>()
const openedNotes = ref<Anchor>()
const linkedNotes = (anchor: Anchor) => notesAt(props.notesByPlayer.get(anchor.item) ?? [], anchor)
const diagram = computed(() => readerDiagram(props.items))
const entries = computed(() => {
  const visible = props.visible ?? props.items
  const inDiagram = new Set(diagram.value.map(item => item.id))
  const shownDrawing = visible.filter(item => inDiagram.has(item.id))
  const first = shownDrawing[0]?.id
  return visible.flatMap(item => {
    if (item.id === first) return [{ item, drawing: shownDrawing, region: diagram.value }]
    return inDiagram.has(item.id) ? [] : [{ item, drawing: item.points ? [item] : [], region: [item] }]
  })
})

watch(() => props.quizId, id => {
  if (!id || !reader.value) return
  const target = reader.value.querySelector<HTMLElement>(`[data-item-id="${props.quizContext ?? id}"]`)
  if (target) reader.value.scrollTop += target.getBoundingClientRect().top - reader.value.getBoundingClientRect().top
}, { flush: 'post' })

function toggleNotes(anchor: Anchor) {
  const current = openedNotes.value
  openedNotes.value = current?.item === anchor.item && current.page === anchor.page && current.timeMs === anchor.timeMs ? undefined : anchor
  emit('mediaInteract')
}
</script>

<template>
  <div ref="reader" class="min-h-0 flex-1 overflow-y-auto overscroll-contain bg-background">
    <ol class="mx-auto grid w-full max-w-prose gap-4 p-4 sm:p-6" v-bind="i18n.content">
      <li v-for="{ item, drawing, region } in entries" :key="item.id" :data-item-id="item.id" class="min-w-0">
        <template v-if="item.kind === 'quiz'">
          <div v-if="item.id === quizId" class="rounded-lg border"><slot name="quiz" /></div>
          <div v-else class="grid justify-items-start gap-2 rounded-lg border p-3">
            <p class="whitespace-pre-wrap wrap-anywhere">{{ item.text }}</p>
            <Button v-if="quizStates?.has(item.id)" variant="outline" class="pointer-coarse:min-h-11" @click="emit('quiz', item.id)">{{ i18n.t('lectureQuiz') }}</Button>
          </div>
        </template>
        <template v-else-if="item.kind === 'slides' && item.document">
          <BoardSlidesPlayer :item="item" :title="slideTitle(item)" :src="documentUrl(item.document)" :page="pageAt(slidePages, item)" :acquire="acquireDeck" inline
            :notes="linkedNotes({ item: item.id, page: pageAt(slidePages, item) }).length" :can-annotate="canAnnotate"
            :show-ask="canAskSlide(item)" :can-ask="!slideAskBusy"
            @page="emit('slidePage', item.id, $event); openedNotes = undefined; emit('mediaInteract')"
            @expanded="open => { if (open) emit('mediaInteract') }"
            @note="emit('note', { item: item.id, page: pageAt(slidePages, item) })"
            @reveal="toggleNotes({ item: item.id, page: pageAt(slidePages, item) })" @ask="emit('askSlide', item)" />
        </template>
        <template v-else-if="item.kind === 'clip'">
          <template v-if="recording && item.media === recording.id">
            <p v-if="item.text" class="mb-2 wrap-anywhere">{{ item.text }}</p>
            <BoardClipPlayer :item="item" :src="clipSource(recording.url, item.startMs)" inline
              :video="isVideo(recording.contentType)" :label="item.text || i18n.t('canvasClip')"
              :notes="notesByPlayer.get(item.id) ?? []" :can-annotate="canAnnotate" @play="emit('mediaInteract')"
              @note="timeMs => emit('note', { item: item.id, timeMs })" @reveal="timeMs => toggleNotes({ item: item.id, timeMs })" />
          </template>
          <p v-else class="text-muted-foreground">{{ i18n.t('canvasClipUnavailable') }}</p>
        </template>
        <img v-else-if="item.kind === 'image' && item.media && imageUrl" :src="imageUrl(item.media)" :alt="item.text"
          class="max-h-96 w-full object-contain" loading="lazy" />
        <LectureReaderDrawing v-else-if="drawing.length" :items="drawing" :region="region" />
        <p v-else-if="item.text" class="whitespace-pre-wrap wrap-anywhere leading-relaxed"
          :class="item.kind === 'text' ? '' : 'rounded-md border bg-muted px-3 py-2'">{{ item.text }}</p>
        <div v-else-if="item.kind === 'rectangle' || item.kind === 'ellipse'" class="h-12 w-28 border border-current bg-muted"
          :class="item.kind === 'ellipse' ? 'rounded-[50%]' : 'rounded-md'" aria-hidden="true" />
        <ul v-if="openedNotes?.item === item.id" class="mt-2 grid gap-2">
          <li v-for="note in linkedNotes(openedNotes)" :key="note.id" class="rounded-md border px-3 py-2 whitespace-pre-wrap wrap-anywhere">{{ note.text }}</li>
        </ul>
      </li>
    </ol>
  </div>
</template>
