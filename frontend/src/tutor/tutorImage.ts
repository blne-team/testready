import { tutorImageDataLimit } from '@testready/shared'
import { canvasToJpegDataUrl, fileToCanvas } from '@/ui/image'

export interface TutorAttachment {
  dataUrl: string
  preview: string
}

export async function readTutorImage(file: File): Promise<TutorAttachment> {
  const supported = file.type
    ? ['image/jpeg', 'image/png', 'image/webp'].includes(file.type)
    : /\.(?:jpe?g|png|webp)$/i.test(file.name)
  if (!supported || file.size > 20 * 1024 * 1024) throw new Error('Invalid image')

  const canvas = await fileToCanvas(file, 1600)
  const context = canvas.getContext('2d')!
  context.globalCompositeOperation = 'destination-over'
  context.fillStyle = '#fff'
  context.fillRect(0, 0, canvas.width, canvas.height)

  const dataUrl = canvasToJpegDataUrl(canvas)
  if (dataUrl === 'data:,' || dataUrl.length > tutorImageDataLimit) throw new Error('Image exceeds upload limit')
  return { dataUrl, preview: canvasToJpegDataUrl(canvas, 448) }
}
