import { rasterImageType, storedFileLimits } from '@testready/shared'

/** The longest side, in pixels, of an image the app sends to the tutor or renders itself (`full`) and of a thumbnail. */
export const imageSides = { full: 1600, thumbnail: 448 } as const
const jpegQuality = 0.85
/** The quality of a lossy WebP, which keeps transparency, when a stored image is encoded again. */
const webpQuality = 0.9
/**
 * How many times a stored image that is still too large after encoding is scaled down again before it is refused, and the
 * share of the size its bytes suggest that each attempt aims below, as a smaller image does not shrink exactly by area.
 */
const encodeAttempts = 4
const rescaleMargin = 0.9

/** Every image a person may choose to store: any format the browser reads, SVG drawings among them (`storedImage`). */
export const storedImageAccept = 'image/*'

/**
 * Why `storedImage` could not prepare an image: the browser cannot read it (`unreadable`), or it stays larger than the
 * site's limit however far it is scaled down (`too_large`).
 */
export class StoredImageError extends Error {
  constructor(readonly reason: 'unreadable' | 'too_large') {
    super(`The image is ${reason.replace('_', ' ')}.`)
  }
}

async function fileToCanvas(file: Blob, maxSide: number): Promise<HTMLCanvasElement> {
  const bitmap = await createImageBitmap(file)
  const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(bitmap.width * scale)
  canvas.height = Math.round(bitmap.height * scale)
  canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
  bitmap.close()
  return canvas
}

/** Paints white behind a canvas's transparent pixels, as JPEG has no transparency. */
function onWhite(canvas: HTMLCanvasElement) {
  const context = canvas.getContext('2d')!
  context.globalCompositeOperation = 'destination-over'
  context.fillStyle = '#ffffff'
  context.fillRect(0, 0, canvas.width, canvas.height)
  context.globalCompositeOperation = 'source-over'
  return canvas
}

/** An image file drawn on white, since JPEG has no transparency, at most `maxSide` pixels on its longest side. */
export async function opaqueCanvas(file: Blob, maxSide: number) {
  return onWhite(await fileToCanvas(file, maxSide))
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

/** The canvas encoded as `type`, or undefined when the browser cannot encode that type (it answers another). */
const encoded = (canvas: HTMLCanvasElement, type: string, quality?: number) =>
  new Promise<Blob | undefined>(resolve => canvas.toBlob(blob => resolve(blob?.type === type ? blob : undefined), type, quality))

/** Whether any pixel of the canvas is not fully opaque. */
function hasTransparency(canvas: HTMLCanvasElement) {
  const { data } = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height)
  for (let alpha = 3; alpha < data.length; alpha += 4) if (data[alpha]! < 255) return true
  return false
}

/** Whether `file` is an SVG drawing, by its type or, when the browser gives none, by how it starts. */
export const isSvgFile = async (file: Blob) => file.type === 'image/svg+xml'
  || /^\s*(<\?xml[^>]*>\s*)?(<!--[\s\S]*?-->\s*)*(<!DOCTYPE[^>]*>\s*)?<svg[\s>]/i.test(await file.slice(0, 512).text())

/**
 * An SVG drawing rasterized as a PNG, at `storedFileLimits.imageSide` pixels on its longest side. The browser draws it
 * as an image, which runs none of its scripts and loads nothing it links to, so no SVG is ever stored or served.
 */
async function rasterizedSvg(file: Blob): Promise<Blob> {
  const url = URL.createObjectURL(new Blob([file], { type: 'image/svg+xml' }))
  try {
    const image = new Image()
    image.src = url
    await image.decode()
    // A drawing without its own size has the browser's default replaced-element size, whose shape is kept.
    const [width, height] = [image.naturalWidth || image.width || 300, image.naturalHeight || image.height || 150]
    const scale = storedFileLimits.imageSide / Math.max(width, height)
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(width * scale))
    canvas.height = Math.max(1, Math.round(height * scale))
    canvas.getContext('2d')!.drawImage(image, 0, 0, canvas.width, canvas.height)
    const png = await encoded(canvas, 'image/png')
    if (!png) throw new StoredImageError('unreadable')
    return png
  } catch (error) {
    throw error instanceof StoredImageError ? error : new StoredImageError('unreadable')
  } finally {
    URL.revokeObjectURL(url)
  }
}

/**
 * Encodes an image too large to store, or in a format the site does not store, at most `maxSide` pixels on its longest
 * side: as PNG, WebP and JPEG, keeping the smallest; an image with transparent pixels keeps them, so it is a PNG or a WebP
 * unless the browser encodes neither. Still too large, it is scaled down again, a few times at most.
 */
async function reencoded(file: Blob, maxBytes: number): Promise<{ blob: Blob; width: number; height: number }> {
  let side: number = storedFileLimits.imageSide
  for (let attempt = 0; attempt < encodeAttempts; attempt++) {
    const canvas = await fileToCanvas(file, side).catch(() => { throw new StoredImageError('unreadable') })
    const transparent = hasTransparency(canvas)
    const keeping = [await encoded(canvas, 'image/png'), await encoded(canvas, 'image/webp', webpQuality)].filter(blob => !!blob)
    const opaque = transparent && keeping.length ? [] : [await encoded(onWhite(canvas), 'image/jpeg', jpegQuality)].filter(blob => !!blob)
    const smallest = [...keeping, ...opaque].sort((a, b) => a.size - b.size)[0]
    if (!smallest) throw new StoredImageError('unreadable')
    if (smallest.size <= maxBytes) return { blob: smallest, width: canvas.width, height: canvas.height }
    side = Math.floor(Math.max(canvas.width, canvas.height) * Math.sqrt(maxBytes / smallest.size) * rescaleMargin)
  }
  throw new StoredImageError('too_large')
}

/**
 * The one way an image the person chose becomes a stored image (a question's, a lesson's or a board's), with its size in
 * pixels. A PNG, JPEG, GIF or WebP within `maxBytes`, the site's limit (`wholeUploadBytes`), is stored as it is. A larger
 * one, or another format the browser reads (such as HEIC or AVIF where the browser decodes it), is scaled down to at most
 * `storedFileLimits.imageSide` pixels and encoded again (`reencoded`), and an SVG drawing is rasterized first
 * (`rasterizedSvg`). Throws `StoredImageError` when it cannot.
 */
export async function storedImage(file: Blob, maxBytes: number): Promise<{ blob: Blob; width: number; height: number }> {
  const source = await isSvgFile(file) ? await rasterizedSvg(file) : file
  const type = rasterImageType(String.fromCharCode(...new Uint8Array(await source.slice(0, 12).arrayBuffer())))
  if (type && source.size <= maxBytes) {
    const bitmap = await createImageBitmap(source).catch(() => { throw new StoredImageError('unreadable') })
    const size = { width: bitmap.width, height: bitmap.height }
    bitmap.close()
    return { blob: source.type === `image/${type}` ? source : new Blob([source], { type: `image/${type}` }), ...size }
  }
  return reencoded(source, maxBytes)
}
