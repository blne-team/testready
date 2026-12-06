import { computed, ref, shallowRef } from 'vue'
import {
  recordingCaptions, parseCaptions, type AuthoredModule, type SyllabusOrder, type LectureDraft, type LectureDeck, type LectureRecording, type LectureSave,
} from '@testready/shared'
import { HostedRequestError } from '@/app/http'
import type { BoardRecording, CanvasConnection } from '../useLearningCanvas'
import { authoring, authoringDocument, draftLectureImage, draftLectureMedia } from './api'

function details(lecture: LectureDraft) {
  const { title, objectives, links, media, practice, references } = lecture
  return {
    title, objectives, media,
    links: links.map(link => ({ ...link })),
    practice: practice && { ...practice, questionIds: [...practice.questionIds] },
    references: references.map(reference => ({ ...reference })),
  }
}

/** The lecture's details as its details form edits them. */
export type LectureDetails = ReturnType<typeof details>

const captionText = (media: LectureRecording | null) => media?.cues.length ? recordingCaptions(media.cues, true) : ''
const deckCopy = (deck: LectureDeck | null): LectureDeck => ({ slides: structuredClone(deck?.slides ?? []) })
const canvas = ({ revision, items }: LectureDraft) => ({ revision, items })

export function useLectureWorkspace(initial: LectureDraft, onSaved: (lecture: LectureDraft, modules?: AuthoredModule[]) => void) {
  const id = initial.id
  const saved = shallowRef(initial)
  const draft = ref(details(initial))
  const captions = ref(captionText(initial.media))
  const dirty = computed(() => JSON.stringify(draft.value) !== JSON.stringify(details(saved.value)) || captions.value !== captionText(saved.value.media))
  const stale = ref(false)
  const deck = ref(deckCopy(initial.deck))
  const deckStale = ref(false)
  const deckDirty = computed(() => JSON.stringify(deck.value.slides) !== JSON.stringify(saved.value.deck?.slides ?? []))

  function discardDeck() {
    deck.value = deckCopy(saved.value.deck)
    deckStale.value = false
  }
  const revision = computed(() => saved.value.revision)
  const publishedRevision = computed(() => saved.value.publishedRevision)
  const cues = computed(() => draft.value.media ? parseCaptions(captions.value, draft.value.media.durationMs) : [])
  // Autosaves replace the saved lecture every few seconds; the recording stays the same object until it changes.
  const recording = computed<BoardRecording | null>(previous => {
    const media = saved.value.media
    if (!media) return null
    return previous?.id === media.id && previous.contentType === media.contentType
      ? previous : { id: media.id, contentType: media.contentType, url: draftLectureMedia(id, media.id) }
  })
  let pending: Promise<unknown> = Promise.resolve()

  /** Details, recordings and autosaves use the same revision. Run their requests in order. */
  function serialize<T>(signal: AbortSignal, work: () => Promise<T>): Promise<T> {
    const next = pending.then(() => {
      signal.throwIfAborted()
      return work()
    })
    pending = next.catch(() => {})
    return next
  }

  function adopt(lecture: LectureDraft, resetDetails = false, modules?: AuthoredModule[], resetDeck = false) {
    if (resetDetails || !dirty.value) {
      draft.value = details(lecture)
      captions.value = captionText(lecture.media)
      stale.value = false
    } else if (JSON.stringify(details(lecture)) !== JSON.stringify(details(saved.value))) {
      stale.value = true
    }
    const replaceDeck = resetDeck || !deckDirty.value
    const deckChanged = JSON.stringify(lecture.deck) !== JSON.stringify(saved.value.deck)
    if (!replaceDeck && deckChanged) deckStale.value = true
    saved.value = lecture
    if (resetDeck || (replaceDeck && deckChanged)) discardDeck()
    onSaved(lecture, modules)
  }

  async function refresh(signal: AbortSignal) {
    const { lecture } = await authoring.lecture(id, signal)
    signal.throwIfAborted()
    adopt(lecture)
    return { canvas: canvas(lecture) }
  }

  function mutate<T>(signal: AbortSignal, work: () => Promise<T>) {
    return serialize(signal, async () => {
      try {
        return await work()
      } catch (error) {
        // A conflict means the draft changed elsewhere; failed narration may still have claimed some clips first.
        if (error instanceof HostedRequestError && (error.code === 'management_conflict' || error.code === 'narration_failed')) {
          await refresh(signal)
        }
        throw error
      }
    })
  }

  const connection: CanvasConnection = {
    initial: canvas(initial),
    imageUrl: image => draftLectureImage(id, image),
    documentUrl: document => authoringDocument(initial.learningId, document),
    uploadImage: (image, file, signal) => authoring.uploadImage(id, image, file, signal),
    load: signal => serialize(signal, () => refresh(signal)),
    save: ({ revision: expected, items }, signal) => serialize(signal, async () => {
      const result = await authoring.saveCanvas(id, expected!, items, signal)
      signal.throwIfAborted()
      // A merge can advance the canvas past a concurrent details edit. Keep the earlier details revision so a later
      // form save cannot overwrite that edit. The next details conflict fetches the current draft.
      if (expected === revision.value) {
        saved.value = { ...saved.value, ...result.canvas, revision: result.canvas.revision! }
        onSaved(saved.value)
      }
      return result
    }),
  }

  return {
    connection, draft, captions, cues, dirty, stale, revision, publishedRevision, recording,
    currentCanvas: () => canvas(saved.value),
    discardDetails: () => adopt(saved.value, true),
    deck, deckDirty, deckStale, discardDeck,
    savedDeck: computed(() => saved.value.deck),
    savedNarration: computed(() => saved.value.narration),
    prepareNarration: (signal: AbortSignal) => mutate(signal, async () => {
      const prepared = await authoring.prepareNarration(id, signal)
      signal.throwIfAborted()
      if (prepared.revision === revision.value) adopt({ ...saved.value, narration: prepared.narration })
      else await refresh(signal)
    }),
    saveDeck: (input: LectureDeck, signal: AbortSignal) => mutate(signal, async () => {
      const { lecture } = await authoring.saveDeck(id, revision.value, input, signal)
      signal.throwIfAborted()
      adopt(lecture, false, undefined, true)
    }),
    draftDeck: (instructions: string, signal: AbortSignal) => mutate(signal, async () => {
      const { lecture, unknown } = await authoring.draftLecture(id, instructions, revision.value, signal)
      signal.throwIfAborted()
      adopt(lecture, true, undefined, true)
      return unknown
    }),
    saveDetails: (input: LectureSave, signal: AbortSignal) => mutate(signal, async () => {
      const { lecture, modules } = await authoring.saveLecture(id, { ...input,
        learningId: initial.learningId, revision: revision.value,
      }, signal)
      signal.throwIfAborted()
      adopt({ ...saved.value, ...input, ...lecture }, true, modules)
    }),
    move: (order: SyllabusOrder, signal: AbortSignal) => mutate(signal, async () => {
      const syllabus = await authoring.orderSyllabus(initial.learningId, order, signal)
      signal.throwIfAborted()
      adopt({ ...saved.value, ...syllabus.lectures.find(lecture => lecture.id === id)! }, false, syllabus.modules)
      return syllabus
    }),
    status: (action: 'publish' | 'withdraw', signal: AbortSignal) => mutate(signal, async () => {
      const { lecture, modules } = await authoring.lectureStatus(id, revision.value, action, signal)
      signal.throwIfAborted()
      adopt(lecture, false, modules)
    }),
    upload: (file: File, duration: number, signal: AbortSignal) => mutate(signal, async () => {
      const { lecture } = await authoring.uploadMedia(id, revision.value, duration, file, signal)
      signal.throwIfAborted()
      adopt({ ...saved.value, ...lecture }, true)
      return lecture.media ?? undefined
    }),
    removeMedia: (signal: AbortSignal) => mutate(signal, async () => {
      const { lecture } = await authoring.removeMedia(id, revision.value, signal)
      signal.throwIfAborted()
      adopt({ ...saved.value, ...lecture }, true)
    }),
  }
}
