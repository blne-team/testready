import { tutorImageDataLimit } from '@testready/shared'
import { canvasToJpegDataUrl, imageSides, opaqueCanvas, storedImage } from '@/ui/image'

export interface TutorAttachment {
  dataUrl: string
  preview: string
}

/**
 * The most bytes a tutor image has, so its `data:` URL stays within `tutorImageDataLimit`: base64 carries 3 bytes in 4
 * characters, after the URL's header (`data:image/webp;base64,`, as long as the longest).
 */
const tutorImageBytes = Math.floor((tutorImageDataLimit - 'data:image/webp;base64,'.length) / 4) * 3

const dataUrlOf = (blob: Blob) => new Promise<string>((resolve, reject) => {
  const reader = new FileReader()
  reader.onload = () => resolve(reader.result as string)
  reader.onerror = () => reject(reader.error)
  reader.readAsDataURL(blob)
})

/**
 * A photo, screenshot or drawing for the tutor as a `data:` URL, with a thumbnail: prepared as every stored image is
 * (`storedImage`), scaled down until it fits a tutor image. Throws `StoredImageError` when it cannot.
 */
export async function readTutorImage(file: File): Promise<TutorAttachment> {
  const { blob } = await storedImage(file, tutorImageBytes)
  return { dataUrl: await dataUrlOf(blob), preview: canvasToJpegDataUrl(await opaqueCanvas(blob, imageSides.thumbnail), imageSides.thumbnail) }
}
