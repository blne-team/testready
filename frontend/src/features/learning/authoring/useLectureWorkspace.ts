import { computed, ref, shallowRef } from 'vue'
import {
  recordingCaptions, parseCaptions, type AuthoredModule, type SyllabusOrder, type LectureDraft, type LectureRecording, type LectureSave,
} from '@testready/shared'
import { HostedRequestError } from '@/app/http'
import type { CanvasConnection } from '../useLearningCanvas'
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

const captionText = (media: LectureRecording | null) => media?.cues.length ? recordingCaptions(media.cues, true) : ''
const canvas = ({ revision, items }: LectureDraft) => ({ revision, items })

export function useLectureWorkspace(initial: LectureDraft, onSaved: (lecture: LectureDraft, modules?: AuthoredModule[]) => void) {
  const id = initial.id
  const saved = shallowRef(initial)
  const draft = ref(details(initial))
  const captions = ref(captionText(initial.media))
  const dirty = computed(() => JSON.stringify(draft.value) !== JSON.stringify(details(saved.value)) || captions.value !== captionText(saved.value.media))
  const stale = ref(false)
  const revision = computed(() => saved.value.revision)
  const publishedRevision = computed(() => saved.value.publishedRevision)
  const cues = computed(() => draft.value.media ? parseCaptions(captions.value, draft.value.media.durationMs) : [])
  const recording = computed(() => saved.value.media && {
    id: saved.value.media.id, contentType: saved.value.media.contentType, url: draftLectureMedia(id, saved.value.media.id),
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

  function adopt(lecture: LectureDraft, resetDetails = false, modules?: AuthoredModule[]) {
    if (resetDetails || !dirty.value) {
      draft.value = details(lecture)
      captions.value = captionText(lecture.media)
      stale.value = false
    } else if (JSON.stringify(details(lecture)) !== JSON.stringify(details(saved.value))) {
      stale.value = true
    }
    saved.value = lecture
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
        if (error instanceof HostedRequestError && error.code === 'management_conflict') await refresh(signal)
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
    draftCanvas: (instructions: string, signal: AbortSignal) => mutate(signal, async () => {
      const { lecture, unknown } = await authoring.draftLecture(id, instructions, revision.value, signal)
      signal.throwIfAborted()
      adopt(lecture, true)
      return { canvas: canvas(lecture), unknown }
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
      adopt({ ...saved.value, ...lecture }, false, modules)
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
