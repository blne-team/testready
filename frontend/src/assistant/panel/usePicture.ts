import { computed, shallowRef } from 'vue'
import { assistantLimits, newId } from '@testready/shared'
import { useOrganization } from '@/app/access/organization'
import { prepareStoredImage } from '@/app/content/storedImages'
import { useRequestTask } from '@/app/requests/useRequestTask'
import { thumbnailOf } from '@/ui/documents/image'

/** A picture to show with a question: its bytes, which are stored as it is asked, and a small copy to look at until then. */
export interface Picture { id: string; blob: Blob; preview: string }

/** The picture someone is about to show, while their model reads pictures. */
export function usePicture() {
  const organization = useOrganization()
  const { busy, message, run, cancel } = useRequestTask()
  const picture = shallowRef<Picture | null>(null)
  const offered = computed(() => !!organization.current?.tutorModel?.acceptsImages)

  function choose(file: File) {
    cancel()
    void run(async signal => {
      const { blob } = await prepareStoredImage(file, assistantLimits.pictureBytes)
      const preview = await thumbnailOf(blob)
      if (!signal.aborted) picture.value = { id: newId(), blob, preview }
    }, 'assistantPictureFailed')
  }
  /** Takes a picture they paste. Text that comes with it is pasted as ever. */
  function paste(event: ClipboardEvent) {
    const file = offered.value && [...event.clipboardData?.files ?? []].find(({ type }) => type.startsWith('image/'))
    if (!file) return
    if (!event.clipboardData!.getData('text/plain')) event.preventDefault()
    choose(file)
  }
  function drop() {
    cancel()
    message.value = picture.value = null
  }
  return { picture, offered, busy, message, choose, paste, drop }
}
