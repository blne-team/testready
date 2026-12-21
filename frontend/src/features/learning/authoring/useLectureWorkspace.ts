import equal from 'fast-deep-equal'
import { computed, ref, shallowRef } from 'vue'
import type { AuthoredModule, LectureDraft, LectureInput, LessonDocument, LessonLayoutWarning, SyllabusOrder } from '@testready/shared'
import { HostedRequestError } from '@/app/http'
import { useDraft } from '@/app/useDraft'
import { authoring } from './api'
import { lessonSaves } from './lessonSaves'

function details(lecture: LectureDraft) {
  const { title, objectives, practice, references, announced = false } = lecture
  return {
    title, objectives, announced,
    practice: practice && { ...practice, questionIds: [...practice.questionIds] },
    references: references.map(reference => ({ ...reference })),
  }
}

/** The lecture's details as its details form edits them. */
export type LectureDetails = ReturnType<typeof details>

/**
 * One lecture in its editor: its details, lesson and narration, all saved at the lecture's one revision. Every
 * request runs in order, and a conflict reloads the draft so the author sees what changed.
 */
export function useLectureWorkspace(initial: LectureDraft, onSaved: (lecture: LectureDraft, modules?: AuthoredModule[]) => void) {
  const id = initial.id
  const saved = shallowRef(initial)
  const { draft, dirty, commit } = useDraft(() => details(saved.value))
  /** The details were saved elsewhere while the author has edits of their own, which they keep until they discard them. */
  const stale = ref(false)
  const revision = computed(() => saved.value.revision)
  const publishedRevision = computed(() => saved.value.publishedRevision)
  let pending: Promise<unknown> = Promise.resolve()

  function adopt(lecture: LectureDraft, resetDetails = false, modules?: AuthoredModule[]) {
    if (resetDetails || !dirty.value) stale.value = false
    else if (!equal(details(lecture), details(saved.value))) stale.value = true
    saved.value = lecture
    if (resetDetails) commit(details(lecture))
    onSaved(lecture, modules)
  }

  function mutate<T>(signal: AbortSignal, work: () => Promise<T>): Promise<T> {
    const next = pending.then(async () => {
      signal.throwIfAborted()
      try {
        return await work()
      } catch (error) {
        // A conflict means the draft changed elsewhere; failed narration may still have prepared some clips first.
        if (error instanceof HostedRequestError && (error.code === 'management_conflict' || error.code === 'narration_failed')) {
          const lecture = await authoring.lecture(id, signal)
          if (!signal.aborted) adopt(lecture)
        }
        throw error
      }
    })
    pending = next.catch(() => {})
    return next
  }

  return {
    draft, dirty, stale, revision, publishedRevision,
    lesson: computed(() => saved.value.lesson),
    narration: computed(() => saved.value.narration),
    discardDetails: () => adopt(saved.value, true),
    /**
     * Saves `lesson` whole in as many requests as its pages need (`lessonSaves`), each at the revision the one before
     * left, then reads the lecture back once; answers the layout warnings of its pages.
     */
    saveLesson: (lesson: LessonDocument, signal: AbortSignal) => mutate(signal, async () => {
      const saves = lessonSaves(lesson)
      const warnings: LessonLayoutWarning[] = []
      let at = revision.value
      for (const save of saves) {
        const result = await authoring.saveLesson(id, { ...save, revision: at }, signal)
        signal.throwIfAborted()
        at = result.revision
        warnings.push(...result.warnings)
      }
      adopt(await authoring.lecture(id, signal))
      return warnings
    }),
    uploadMedia: (media: string, file: Blob, signal: AbortSignal) => authoring.uploadMedia(id, media, file, signal),
    /**
     * Prepares the draft's narration in rounds, each request synthesizing what one request may, until no clip remains;
     * the narration shows each round's progress.
     */
    prepareNarration: (signal: AbortSignal) => mutate(signal, async () => {
      let remaining = Number.POSITIVE_INFINITY
      while (remaining > 0) {
        const prepared = await authoring.prepareNarration(id, signal)
        signal.throwIfAborted()
        if (prepared.revision !== revision.value) return adopt(await authoring.lecture(id, signal))
        adopt({ ...saved.value, narration: prepared.narration })
        // Each round prepares some of what remains; a round that prepared nothing would never end.
        if (prepared.remaining >= remaining) throw new Error('Narration made no progress')
        remaining = prepared.remaining
      }
    }),
    saveDetails: (input: LectureInput, signal: AbortSignal) => mutate(signal, async () => {
      const { lecture, modules } = await authoring.saveLecture(id, { ...input, learningId: initial.learningId, revision: revision.value }, signal)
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
  }
}
