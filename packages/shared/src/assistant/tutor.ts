import { rasterDataUrlPattern, rasterImageType } from '../board/raster-image.ts'

/** Where a Markdown image in a tutor reply points: inline raster data, or an HTTPS link that opens externally. */
interface TutorImageSource {
  kind: 'inline' | 'link'
  src: string
}

/**
 * The largest image a learner attaches to a tutor question or a tutor reply shows inline, in bytes: an image a model takes
 * in one request, well inside what the providers accept.
 */
const tutorImageBytes = 2_100_000
/** The longest inline image `data:` URL: `tutorImageBytes` in base64, which carries 3 bytes in 4 characters. */
const tutorImageDataLimit = tutorImageBytes / 3 * 4
/** The longest HTTPS image link a tutor reply may carry. */
const tutorImageLinkChars = 2048

/**
 * The media type and base64 data of a raster image `data:` URL: padded base64 whose bytes start with the raster format
 * the URL names.
 */
function rasterDataUrl(value: string): { mimeType: string; data: string } | undefined {
  const [, mime, data] = rasterDataUrlPattern.exec(value) ?? []
  if (!mime || !data || data.length < 16 || data.length % 4 !== 0) return
  const type = mime.toLowerCase()
  if (rasterImageType(atob(data.slice(0, 16))) === type) return { mimeType: `image/${type}`, data }
}

/** The media type and base64 data of an inline tutor image: a raster image `data:` URL within `tutorImageDataLimit`. */
export function inlineTutorImage(value: string) {
  return value.length <= tutorImageDataLimit ? rasterDataUrl(value) : undefined
}

export function tutorImageSource(value: unknown): TutorImageSource | undefined {
  if (typeof value !== 'string') return
  if (value.startsWith('data:')) return inlineTutorImage(value) && { kind: 'inline', src: value }
  if (value.length > tutorImageLinkChars) return
  try {
    const url = new URL(value)
    if (url.protocol === 'https:' && !url.username && !url.password) return { kind: 'link', src: url.href }
  } catch {
    // A model may return a relative URL or an invalid image reference.
  }
}
