import { lottieMediaType } from './lottie.ts'
import type { BoardObjectKind } from './board-object.ts'
import { rasterImageFits, rasterImageMediaTypes } from './raster-image.ts'

/**
 * The lesson objects that show a stored file of their lecture (`media`), by the media types of the files each shows: an
 * `image` a raster image, an `animation` a Lottie animation. One store holds a lecture's files, each with the kind of
 * object it is for, so a lesson shows a file only through an object of its kind.
 */
export const lessonMedia = {
  image: rasterImageMediaTypes,
  animation: [lottieMediaType],
} as const satisfies Partial<Record<BoardObjectKind, readonly string[]>>
export type LessonMediaKind = keyof typeof lessonMedia

/** The kind of lesson object a file of media type `type` is for, or undefined when a lesson shows no such file. */
export const lessonMediaKind = (type: string) =>
  (Object.keys(lessonMedia) as LessonMediaKind[]).find(kind => (lessonMedia[kind] as readonly string[]).includes(type))

/**
 * Whether a file's first bytes (`head`, read as a binary string) are of the media type `type` it declares: a raster
 * image's signature, or the opening brace of a JSON document. The browser reads an animation whole before a lesson plays
 * it (`readAnimation`).
 */
export function lessonMediaFits(type: string, head: string) {
  switch (lessonMediaKind(type)) {
    case 'image': return rasterImageFits(type, head)
    case 'animation': return /^(?:\xef\xbb\xbf)?\s*\{/.test(head)
    default: return false
  }
}
