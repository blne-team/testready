import type { LessonDocument, LessonObject } from '@testready/shared'

/** What the sample lesson's steps say, each read aloud as one clip. */
export const spoken = ['First identify the two quantities in the example.', 'Read their units before you calculate.'] as const

/**
 * A small valid lesson: one page with a figure and a notes column, two narrated steps and a silent step that asks a
 * question. `extra` objects are added in a last step; an image among them names `media`.
 */
export function sampleLesson(...extra: LessonObject[]): LessonDocument {
  return {
    version: 1, lang: 'en',
    pages: [{ id: 'p1', regions: [
      { id: 'figure', kind: 'figure', box: { x: 0, y: 0, width: 60, height: 100 } },
      { id: 'notes', kind: 'flow', box: { x: 62, y: 0, width: 38, height: 100 } },
    ],
    objects: [
      { id: 'title', region: 'notes', kind: 'heading', text: 'The winding method' },
      { id: 'primary', region: 'figure', box: { x: 10, y: 10, width: 30, height: 10 }, kind: 'label', text: 'Primary winding', color: 'ink' },
      { id: 'check', region: 'notes', kind: 'question', item: {
        prompt: 'Which winding takes the supply?', explanation: 'The supply side is the primary.',
        interaction: { kind: 'choice', multiple: false, options: [
          { id: 'a', text: 'The primary', correct: true, feedback: 'Yes: the supply drives the primary.' },
          { id: 'b', text: 'The secondary', correct: false, feedback: 'The secondary feeds the load.' },
        ] },
      } },
      ...extra,
    ],
    steps: [
      { id: 's1', say: spoken[0], ops: [{ op: 'add', id: 'title' }] },
      { id: 's2', say: spoken[1], ops: [{ op: 'add', id: 'primary' }, { op: 'emphasize', id: 'title', mark: 'underline' }] },
      { id: 's3', say: '', ops: [{ op: 'add', id: 'check' }], ask: 'check' },
      ...extra.length ? [{ id: 's4', say: '', ops: extra.map(item => ({ op: 'add' as const, id: item.id })) }] : [],
    ] }],
  }
}

/** The sample lesson's only page. */
export const firstPage = (lesson: LessonDocument) => lesson.pages[0]!

/** An image object in the sample lesson's figure, showing lecture image `media`. */
export const lessonImage = (media: string, box = { x: 50, y: 50, width: 40, height: 40 }): LessonObject =>
  ({ id: 'picture', region: 'figure', box, kind: 'image', media, alt: 'The winding diagram' })
export const lessonAnimation = (media: string, box = { x: 50, y: 50, width: 40, height: 40 }): LessonObject =>
  ({ id: 'motion', region: 'figure', box, kind: 'animation', media, alt: 'The rotor turning' })
/** A small Lottie animation's JSON: one second at 30 frames per second, with no layers. */
export const lottie = new TextEncoder().encode(JSON.stringify({ v: '5.7.4', fr: 30, ip: 0, op: 30, w: 320, h: 180, layers: [] }))

/** The body of `PUT …/lectures/:id/lesson` that saves `lesson` whole in one request, at `revision`. */
export const lessonSave = (revision: number, { lang, macros, pages }: LessonDocument) =>
  ({ revision, lang, ...macros && { macros }, order: pages.map(page => page.id), pages })

/** A one-pixel PNG, the smallest raster image a lesson shows. */
export const pixel = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl2b00AAAAASUVORK5CYII='
