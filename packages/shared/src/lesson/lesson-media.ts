import { lottieMediaType } from '../board/lottie.ts'
import type { BoardObjectKind } from '../board/board-object.ts'
import { rasterImageFits, rasterImageMediaTypes } from '../board/raster-image.ts'

/**
 * The lesson objects that show a stored file of their lecture (`media`): the media types of the files each shows, and
 * whether a file's first bytes (`head`, read as a binary string) are of the type it declares. An `image` shows a raster
 * image, by its signature; an `animation` a Lottie animation, by its JSON's opening brace, as the browser reads one whole
 * before a lesson plays it (`readAnimation`). One store holds a lecture's files, each with the kind of
 * object it is for, so a lesson shows a file only through an object of its kind.
 */
export const lessonMedia = {
  image: { types: rasterImageMediaTypes, fits: rasterImageFits },
  animation: { types: [lottieMediaType], fits: (_type: string, head: string) => /^(?:\xef\xbb\xbf)?\s*\{/.test(head) },
} as const satisfies Partial<Record<BoardObjectKind, { types: readonly string[]; fits: (type: string, head: string) => boolean }>>
export type LessonMediaKind = keyof typeof lessonMedia

/** The kind of lesson object a file of media type `type` is for, or undefined when a lesson shows no such file. */
export const lessonMediaKind = (type: string) =>
  (Object.keys(lessonMedia) as LessonMediaKind[]).find(kind => (lessonMedia[kind].types as readonly string[]).includes(type))

/** Whether a file's first bytes (`head`) are of the media type `type` it declares, one a lesson shows. */
export function lessonMediaFits(type: string, head: string) {
  const kind = lessonMediaKind(type)
  return !!kind && lessonMedia[kind].fits(type, head)
}
