import { boardObjectLimits, lessonSchemaVersion, type LessonDocument, type LessonPage } from '@testready/shared'

/**
 * A figure an author brings to a lesson, a page of it each: a stored lecture file, an image (a photo, a scan or a slide of
 * a deck) or an animation, named by its file's id, or an SVG drawing kept as an illustration, named by an id of its own.
 * `alt` says what it shows.
 */
export type Figure = { alt: string } & ({ kind: 'image' | 'animation'; media: string } | { kind: 'illustration'; id: string; svg: string })

const wholePage = { x: 0, y: 0, width: 100, height: 100 }

/** Alt text from the words a figure carries, within the limit and cut between words, or `name` when it carries none. */
export function figureAlt(text: string, name: string) {
  const words = text.replace(/\s+/g, ' ').trim()
  if (words.length <= boardObjectLimits.altChars) return words || name.slice(0, boardObjectLimits.altChars)
  const cut = words.slice(0, boardObjectLimits.altChars + 1)
  const space = cut.lastIndexOf(' ')
  return space > 0 ? cut.slice(0, space) : cut.slice(0, boardObjectLimits.altChars)
}

/**
 * A lesson page that shows one figure across a page-wide figure region, added by one silent step (an animation plays at its
 * own speed). Its ids come from the figure's, which no other figure shares, so figures add to a lesson without colliding
 * with its pages.
 */
function figurePage(figure: Figure): LessonPage {
  const key = ('media' in figure ? figure.media : figure.id).replaceAll('-', '')
  const ids = { page: `page-${key}`, region: `area-${key}`, object: `figure-${key}`, step: `show-${key}` }
  const shown = 'media' in figure ? { kind: figure.kind, media: figure.media } : { kind: figure.kind, svg: figure.svg }
  return {
    id: ids.page,
    regions: [{ id: ids.region, kind: 'figure', box: wholePage }],
    objects: [{ id: ids.object, region: ids.region, box: wholePage, alt: figure.alt, ...shown }],
    steps: [{ id: ids.step, say: '', ops: [{ op: 'add', id: ids.object }] }],
  }
}

/** The lesson with a page for each figure after its own, or a lesson of the figures alone in `lang`. */
export function withFigures(lesson: LessonDocument | undefined, figures: readonly Figure[], lang: string): LessonDocument {
  const pages = figures.map(figurePage)
  return lesson ? { ...lesson, pages: [...lesson.pages, ...pages] } : { version: lessonSchemaVersion, lang, pages }
}
