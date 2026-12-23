import { lottieMediaType, materialFormatOf, newId, storedFileLimits, viewAccept, type LessonMediaKind } from '@testready/shared'
import { prepareStoredImage } from '@/app/storedImages'
import { isAnimationFile, storedAnimation } from '@/ui/animation'
import { isSvgFile, storedImageAccept } from '@/ui/image'
import { figureAlt, type Figure } from './figurePages'

/** A lecture file ready to store: its new id, its kind, and its bytes as the site stores them. */
export interface LectureFile { media: string; kind: LessonMediaKind; blob: Blob }

/** What reads a chosen file: the files its chooser offers (`accept`), and whether it is the one for `file`. */
interface Reader {
  accept: string
  reads: (file: File) => boolean | Promise<boolean>
}

/** How a file is prepared as a lecture file of each kind; an image is whatever no other kind reads. */
const lectureFiles: Record<LessonMediaKind, Reader & { prepare: (file: Blob) => Promise<Blob> }> = {
  animation: { accept: `${lottieMediaType},.json`, reads: isAnimationFile, prepare: storedAnimation },
  image: { accept: storedImageAccept, reads: () => true, prepare: async file => (await prepareStoredImage(file)).blob },
}
const lectureFileKinds = Object.keys(lectureFiles) as LessonMediaKind[]

const prepared = async (file: Blob, kind: LessonMediaKind): Promise<LectureFile> => ({ media: newId(), kind, blob: await lectureFiles[kind].prepare(file) })

/** The first of `readers` that reads `file`. */
async function readerOf<R extends Reader>(readers: readonly R[], file: File) {
  for (const reader of readers) if (await reader.reads(file)) return reader
  return undefined
}

const acceptOf = (readers: readonly Reader[]) => readers.map(reader => reader.accept).join(',')

/** A figure read from a file, with the lecture file it shows, if any. `pictured`: a drawing kept as a picture of itself. */
interface ReadFigure { figure: Figure; file?: LectureFile; pictured?: boolean }

/** A format that becomes lesson pages, a figure each, read one at a time. */
interface FigureSource extends Reader {
  figures: (file: File, name: string, signal: AbortSignal) => AsyncIterable<ReadFigure>
}

/** The figure that shows `source` as a lecture file of `kind`; `alt` says what it shows. */
async function stored(source: Blob, kind: LessonMediaKind, alt: string): Promise<ReadFigure> {
  const file = await prepared(source, kind)
  return { file, figure: { kind, media: file.media, alt } }
}

/** A PDF deck: each page drawn in the browser as an image, described by its own text. */
const deck: FigureSource = {
  accept: viewAccept('pdf'),
  reads: file => materialFormatOf(file.name)?.view === 'pdf',
  async *figures(file, name, signal) {
    const { pdfSlides } = await import('@/ui/pdfText')
    for await (const slide of pdfSlides(file, storedFileLimits.imageSide, signal)) {
      yield stored(slide.image, 'image', figureAlt(slide.text, `${name} ${slide.number}/${slide.count}`))
    }
  },
}

/**
 * An SVG figure, kept as an illustration, sharp at any size and with its named parts, or as a picture when it draws with
 * more than an illustration does.
 */
const drawing: FigureSource = {
  accept: 'image/svg+xml',
  reads: isSvgFile,
  async *figures(file, name) {
    const { svgIllustration } = await import('@/ui/svgFigure')
    const illustration = await svgIllustration(file)
    if (illustration) yield { figure: { kind: 'illustration', id: newId(), svg: illustration.svg, alt: figureAlt(illustration.title ?? '', name) } }
    else yield { ...await stored(file, 'image', figureAlt('', name)), pictured: true }
  },
}

/** A file a lesson shows as it is: a page of its own. */
const single = (kind: LessonMediaKind): FigureSource => ({
  ...lectureFiles[kind],
  async *figures(file, name) { yield stored(file, kind, figureAlt('', name)) },
})

/**
 * Every format that becomes lesson pages; the first that reads a file is its source. A format is added here, and nowhere
 * else in the editor.
 */
const figureSources: readonly FigureSource[] = [deck, drawing, ...lectureFileKinds.map(single)]

/** A file chooser's `accept` for lecture files, and for what becomes lesson pages. */
export const lectureFileAccept = acceptOf(Object.values(lectureFiles))
export const figureAccept = acceptOf(figureSources)

/** `file` prepared as a lecture file of its kind. */
export async function lectureFile(file: File) {
  const kinds = lectureFileKinds.map(kind => ({ ...lectureFiles[kind], kind }))
  return prepared(file, (await readerOf(kinds, file))!.kind)
}

/** The figures of `file`, whichever format it is in. */
export async function* figuresOf(file: File, signal: AbortSignal): AsyncGenerator<ReadFigure> {
  const source = await readerOf(figureSources, file)
  if (source) yield* source.figures(file, file.name.replace(/\.[^.]+$/, ''), signal)
}
