import { inject, provide, reactive, shallowReactive, watchEffect, type InjectionKey } from 'vue'
import { courseLimits, type LecturePicture } from '@testready/shared'
import { useRequestTask } from '@/app/useRequestTask'
import { studyApi } from './studyApi'

interface LecturePictures {
  pictures: ReadonlyMap<string, LecturePicture>
  /** Asks for a lecture's picture, which is read together with the others asked for meanwhile. */
  want: (lecture: string) => void
}
const key: InjectionKey<LecturePictures> = Symbol('lecture pictures')

/**
 * The boards a page pictures its lectures with (`LectureBoard`), each read once, as it comes near the window. One that
 * cannot be read stays blank: it is only a picture. `have` takes one the page read with the rest of it.
 */
export function provideLecturePictures(): { have: (picture: LecturePicture) => void } {
  const pictures = shallowReactive(new Map<string, LecturePicture>())
  const asked = new Set<string>()
  const waiting = reactive(new Set<string>())
  const { busy, message, run } = useRequestTask()
  watchEffect(() => {
    if (busy.value || message.value || !waiting.size) return
    const batch = [...waiting].slice(0, courseLimits.page)
    void run(async signal => {
      const { items, rest } = await studyApi.pictures(batch, signal)
      if (signal.aborted) return
      for (const picture of items) pictures.set(picture.lecture, picture)
      for (const lecture of batch) if (!rest.includes(lecture)) waiting.delete(lecture)
    })
  }, { flush: 'post' })
  provide(key, {
    pictures,
    want(lecture) {
      if (asked.has(lecture)) return
      asked.add(lecture)
      waiting.add(lecture)
    },
  })
  return {
    have(picture) {
      asked.add(picture.lecture)
      pictures.set(picture.lecture, picture)
    },
  }
}
export function useLecturePictures() {
  const provided = inject(key)
  if (!provided) throw new Error('A page provides the pictures of its lectures')
  return provided
}
