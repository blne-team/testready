/**
 * The longest side, in pixels, of an image the app sends or stores (`full`), of a thumbnail, and of a photo read for its
 * text (`ocr`), which keeps more detail for small print.
 */
export const imageSides = { full: 1600, thumbnail: 448, ocr: 2000 } as const
const jpegQuality = 0.85

export async function fileToCanvas(file: Blob, maxSide: number): Promise<HTMLCanvasElement> {
  const bitmap = await createImageBitmap(file)
  const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(bitmap.width * scale)
  canvas.height = Math.round(bitmap.height * scale)
  canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
  bitmap.close()
  return canvas
}

/** An image file drawn on white, since JPEG has no transparency, at most `maxSide` pixels on its longest side. */
export async function opaqueCanvas(file: Blob, maxSide: number) {
  const canvas = await fileToCanvas(file, maxSide)
  const context = canvas.getContext('2d')!
  context.globalCompositeOperation = 'destination-over'
  context.fillStyle = '#ffffff'
  context.fillRect(0, 0, canvas.width, canvas.height)
  return canvas
}

/** A JPEG of an image file and its size, at most `maxSide` pixels on its longest side. */
export async function imageFileToJpeg(file: Blob, maxSide: number) {
  const canvas = await opaqueCanvas(file, maxSide)
  const blob = await new Promise<Blob>((resolve, reject) =>
    canvas.toBlob(result => result ? resolve(result) : reject(new Error('The image could not be encoded.')), 'image/jpeg', jpegQuality))
  return { blob, width: canvas.width, height: canvas.height }
}

/** A JPEG data URL of a canvas, scaled down to at most `maxSide` pixels on its longest side. */
export function canvasToJpegDataUrl(canvas: HTMLCanvasElement, maxSide: number): string {
  let target = canvas
  const largest = Math.max(canvas.width, canvas.height)
  if (largest > maxSide) {
    const scale = maxSide / largest
    target = document.createElement('canvas')
    target.width = Math.round(canvas.width * scale)
    target.height = Math.round(canvas.height * scale)
    target.getContext('2d')!.drawImage(canvas, 0, 0, target.width, target.height)
  }
  return target.toDataURL('image/jpeg', jpegQuality)
}
