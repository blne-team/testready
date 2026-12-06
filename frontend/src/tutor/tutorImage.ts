import { tutorImageDataLimit } from '@testready/shared'
import { canvasToJpegDataUrl, imageSides, opaqueCanvas } from '@/ui/image'

export interface TutorAttachment {
  dataUrl: string
  preview: string
}

/** A photo or screenshot for the tutor as a JPEG data URL, with a thumbnail; a file the browser cannot decode is an error. */
export async function readTutorImage(file: File): Promise<TutorAttachment> {
  const canvas = await opaqueCanvas(file, imageSides.full)
  const dataUrl = canvasToJpegDataUrl(canvas, imageSides.full)
  if (dataUrl.length > tutorImageDataLimit) throw new Error('Image exceeds upload limit')
  return { dataUrl, preview: canvasToJpegDataUrl(canvas, imageSides.thumbnail) }
}
