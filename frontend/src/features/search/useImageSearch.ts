import { ref, computed } from 'vue'
import { fileToCanvas, imageSides } from '@/ui/image'
import { recognizeImage } from './ocr'

export type RecognizePhase = 'idle' | 'loading-model' | 'recognizing'

export function useImageSearch() {
  const phase = ref<RecognizePhase>('idle')
  const failed = ref(false)
  const busy = computed(() => phase.value !== 'idle')

  let generation = 0

  async function recognize(file: Blob): Promise<string | null> {
    const gen = ++generation
    failed.value = false

    try {
      phase.value = 'loading-model'
      const canvas = await fileToCanvas(file, imageSides.ocr)
      phase.value = 'recognizing'
      const text = await recognizeImage(canvas)

      if (gen !== generation) return null
      return text.trim()
    } catch {
      if (gen !== generation) return null
      failed.value = true
      return null
    } finally {
      if (gen === generation) phase.value = 'idle'
    }
  }

  function cancel() {
    generation++
    phase.value = 'idle'
  }

  return { phase, failed, busy, recognize, cancel }
}
