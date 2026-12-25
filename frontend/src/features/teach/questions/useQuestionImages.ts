import { ref } from 'vue'
import { newId } from '@testready/shared'
import { prepareStoredImage } from '@/app/content/storedImages'
import { useRequestTask } from '@/app/requests/useRequestTask'
import { questionsApi } from './api'

/** Stores the images chosen for a set's questions, one at a time, and says to which question (`of`) the one under way or refused belongs. */
export function useQuestionImages(courseId: string, stored: (questionId: string, imageId: string) => void) {
  const { busy, message, run } = useRequestTask()
  const of = ref<string>()
  function store(questionId: string, file: File) {
    if (busy.value) return
    of.value = questionId
    void run(async signal => {
      const { blob } = await prepareStoredImage(file)
      signal.throwIfAborted()
      const imageId = newId()
      await questionsApi.storeImage(courseId, imageId, blob, signal)
      if (!signal.aborted) stored(questionId, imageId)
    }, 'practiceImageUploadFailed')
  }
  return { busy, message, of, store }
}
