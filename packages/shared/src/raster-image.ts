/**
 * The raster image formats every stored or inline image may be (question, board, lesson and tutor images), named by the
 * bytes each starts with. It imports nothing, so every contract that names an image format can use it.
 */
export const rasterImageTypes = ['png', 'jpeg', 'gif', 'webp'] as const
/** The media types of the raster image formats. */
export const rasterImageMediaTypes = rasterImageTypes.map(type => `image/${type}` as const)
type RasterImageType = typeof rasterImageTypes[number]

const imageSignatures: Record<RasterImageType, (head: string) => boolean> = {
  png: head => head.startsWith('\x89PNG\r\n\x1a\n'),
  jpeg: head => head.startsWith('\xff\xd8\xff'),
  gif: head => head.startsWith('GIF8'),
  webp: head => head.startsWith('RIFF') && head.slice(8, 12) === 'WEBP',
}

/** The raster image format that the given bytes start with, read as a binary string of at least 12 characters. */
export function rasterImageType(head: string): RasterImageType | undefined {
  return rasterImageTypes.find(type => imageSignatures[type](head))
}

/** A raster image as a `data:` URL, padded base64 of one of the formats: its format and its data. */
export const rasterDataUrlPattern = new RegExp(`^data:image/(${rasterImageTypes.join('|')});base64,([a-z0-9+/]+={0,2})$`, 'i')

/** Whether a file's first bytes (`head`, a binary string) are of the raster image media type `type` it declares. */
export const rasterImageFits = (type: string, head: string) => `image/${rasterImageType(head)}` === type
