import { env } from 'cloudflare:workers'
import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import {
  agentRequestLimits, boardChangesFields, changesEachItemOnce, itemView, encodeClipTimes, lessonLayoutWarnings, lessonSchemaVersion, materialBatchBodyBytes, materialSectionBatch,
  materialSectionLimits, narrationLimits, newId, plotExpressionChars, plotLimits, practiceSetBatch, practiceSetLimits, requestBodyLimits, sectionBatches, withinPlotBudget,
  learnerLesson, pageLimits, type BoardItem, type LessonHeader, type LessonObject, type LessonPage,
} from '@testready/shared'
import { timedSpeechOf } from '../src/ai/timed-speech'
import { lessonPagesOf } from '../src/platform/lesson-pages'
import { inlineLessonAnimation, inlineLessonImage, lessonSaveBody } from '../src/learning/authoring-input'
import { itemWrites } from '../src/learning/board-items'
import { materialPassages, questionTerms } from '../src/catalog/material-text'
import { revisionField } from '../src/platform/request'
import { digest, fromBase64, toBase64 } from '../src/platform/digest'
import { rasterImageContentType } from '../src/platform/stored-objects'

/**
 * The CPU the largest request of each batched save takes on the Workers runtime: its synchronous work, from the body's
 * JSON to the statements' bound rows, timed inside workerd. Production runs the Free plan, which gives a request 10 ms of
 * CPU, so each save's work stays within `budgetMs` of it, with room for the rest of the request.
 *
 * The runtime's clock moves in whole milliseconds, and each test file runs in an isolate of its own: a path's first run
 * is cold (its schemas and code never ran before in the file's isolate), and the mean of later runs is warm. Run one test
 * alone (`-t`) to read its path's cold time in a fresh isolate, as a request on a new isolate meets it.
 */

const budgetMs = 7
/** The custom metadata R2 keeps with an object, which holds a clip's word times. */
const r2MetadataBytes = 8_192

/** The milliseconds `work` takes: its first run, and the mean of `runs` runs after it. */
function cpu(work: () => unknown, runs = 20) {
  const started = performance.now()
  work()
  const cold = performance.now() - started
  const warmStart = performance.now()
  for (let run = 0; run < runs; run++) work()
  return { cold, warm: (performance.now() - warmStart) / runs }
}

/** The JSON of the largest body `body(units)` of `unit(0)`, `unit(1)` … that stays within `bytes` and `count` units. */
function filled<U>(bytes: number, unit: (index: number) => U, body: (units: U[]) => unknown, count = Infinity) {
  const empty = JSON.stringify(body([])).length
  const units: U[] = []
  // Each unit adds about what it adds alone, with a separator; the last few are dropped until the whole fits.
  for (let size = empty, index = 0; size <= bytes && index < count; index++) {
    const next = unit(index)
    size += JSON.stringify(body([next])).length - empty + 2
    units.push(next)
  }
  while (JSON.stringify(body(units)).length > bytes) units.pop()
  expect(units.length).toBeGreaterThan(0)
  return JSON.stringify(body(units))
}

/** Logs a path's times and checks them against the budget. */
function reported(path: string, bytes: number, { cold, warm }: { cold: number; warm: number }) {
  console.info(`CPU ${path}: cold ${cold.toFixed(0)} ms, warm ${warm.toFixed(2)} ms (${bytes} bytes)`)
  expect(warm).toBeLessThan(budgetMs)
}

const markdown = 'The **primary winding** takes the supply; with $N_p$ turns and $N_s$ on the secondary, $$\\frac{V_p}{V_s} = \\frac{N_p}{N_s}.$$ '
/** A function of `x` of `terms` terms, as long expressions are written. */
const longFunction = (terms: number) => Array.from({ length: terms }, (_, term) => `sin(${term + 1} x) / ${term + 1}`).join(' + ')
/** A plot of `graphs` functions of `terms` terms each. */
const plotOf = (graphs: number, terms: number) => ({
  kind: 'plot' as const, x: [-5, 5] as [number, number], grid: false, graphs: Array.from({ length: graphs }, () => ({ fn: longFunction(terms), color: 'blue' as const })),
})
/** Units `unit(0)` … whose plots' expressions stay within one save's budget, then `filler` units for the rest. */
const plotsThenFiller = <U>(plot: (index: number) => U, filler: (index: number) => U) => {
  let expressions = 0
  return (index: number) => {
    const next = plot(index)
    expressions += plotExpressionChars([next])
    return expressions <= plotLimits.saveExpressionChars ? next : filler(index)
  }
}

describe('the largest lesson page save', () => {
  const lessonRequest = (objects: LessonObject[], say: string) => ({
    revision: 0, lang: 'en', order: ['p1'],
    pages: [{
      id: 'p1',
      regions: [{ id: 'figure', kind: 'figure', box: { x: 0, y: 0, width: 60, height: 100 } }, { id: 'notes', kind: 'flow', box: { x: 62, y: 0, width: 38, height: 100 } }],
      objects,
      steps: objects.map((object, index) => ({ id: `s${index}`, say, ops: [{ op: 'add', id: object.id }] })),
    }],
  })
  /** The route's synchronous work: the body read and validated, the page's layout warnings, and its rows' JSON. */
  const save = (body: string) => () => {
    const { lang, macros, order, pages } = lessonSaveBody.parse(JSON.parse(body))
    const header: LessonHeader = { version: lessonSchemaVersion, lang, ...macros && { macros } }
    lessonLayoutWarnings({ ...header, pages })
    return [JSON.stringify(header), JSON.stringify(order), JSON.stringify(pages)]
  }
  const label = (index: number, box = { x: index % 40 * 2.5, y: Math.floor(index / 40) % 50 * 2, width: 2, height: 1.5 }): LessonObject =>
    ({ id: `o${index}`, region: 'figure', kind: 'label', text: `Winding ${index}`, color: 'ink', box })
  const mixed = (index: number): LessonObject => {
    switch (index % 3) {
      case 0: return { id: `o${index}`, region: 'notes', kind: 'text', text: markdown.repeat(8), color: 'ink' }
      case 1: return label(index)
      default: return { id: `o${index}`, region: 'notes', kind: 'question', item: {
        prompt: `Which winding takes the supply in case ${index}?`, explanation: 'The supply side is the primary.',
        interaction: { kind: 'choice', multiple: false, options: [
          { id: 'a', text: 'The primary', correct: true, feedback: 'Yes: the supply drives the primary.' },
          { id: 'b', text: 'The secondary', correct: false, feedback: 'The secondary feeds the load.' },
          { id: 'c', text: 'Both', correct: false, feedback: 'Only one side takes the supply.' },
        ] },
      } }
    }
  }
  const plot = (index: number): LessonObject => ({ id: `o${index}`, region: 'figure', box: { x: 0, y: 0, width: 50, height: 50 }, ...plotOf(20, 24) })

  it('read back a page of pages as learners read them', () => {
    // Pages of the largest save, as many as one read of `pageLimits.lessonBytes` holds, with the one more row it reads.
    const { pages: [page] } = JSON.parse(filled(requestBodyLimits.lesson, mixed, objects => lessonRequest(objects, 'Read the ratio of the turns.'))) as { pages: [LessonPage] }
    const pages = Array.from({ length: Math.ceil(pageLimits.lessonBytes / JSON.stringify(page).length) + 1 }, (_, index) =>
      JSON.stringify({ ...page, id: `p${index}` }))
    const rows = pages.map((json, index) => ({ position: index, page: json, page_start: pages.slice(0, index).reduce((sum, row) => sum + row.length, 0) }))
    const header = JSON.stringify({ version: lessonSchemaVersion, lang: 'en' })
    reported('lesson pages read', rows.reduce((sum, row) => sum + row.page.length, 0), cpu(() => learnerLesson(lessonPagesOf(header, rows).lesson!)))
  })

  it('of words, labels and questions', () => {
    const body = filled(requestBodyLimits.lesson, mixed, objects => lessonRequest(objects, 'Read the ratio of the turns, then the voltages.'))
    reported('lesson page (words, labels, questions)', body.length, cpu(save(body)))
  })

  it('of plots of long expressions as far as one save takes them, and labels', () => {
    const body = filled(requestBodyLimits.lesson, plotsThenFiller(plot, index => label(index)), objects => lessonRequest(objects, ''))
    reported('lesson page (plots to the budget, labels)', body.length, cpu(save(body)))
  })

  it('of plots past the budget, refused before any expression is read', () => {
    const body = filled(requestBodyLimits.lesson, plot, objects => lessonRequest(objects, ''))
    expect((lessonSaveBody.safeParse(JSON.parse(body)).error?.issues[0] as { params?: unknown } | undefined)?.params).toEqual({ limit: 'plot_expressions_too_long' })
    reported('lesson page (plots past the budget, refused)', body.length, cpu(() => lessonSaveBody.safeParse(JSON.parse(body))))
  })

  it('of labels that all overlap', () => {
    const body = filled(requestBodyLimits.lesson, index => label(index, { x: 10, y: 10, width: 20, height: 20 }), objects => lessonRequest(objects, ''))
    reported('lesson page (overlapping labels)', body.length, cpu(save(body)))
  })

  it('of labels that overlap none', () => {
    const body = filled(requestBodyLimits.lesson, label, objects => lessonRequest(objects, ''))
    reported('lesson page (labels apart)', body.length, cpu(save(body)))
  })
})

describe('the largest section batch', () => {
  /** The route's synchronous work: the batch read and validated, and its searchable passages and terms. */
  const save = (body: string) => () => {
    const batch = materialSectionBatch.parse(JSON.parse(body))
    return [JSON.stringify(materialPassages({ title: 'Measured book', edition: 'First', sections: batch.sections })), JSON.stringify(batch.sections)]
  }
  /** A full batch of `count` sections of `text` in `format`, as the browser sends it. */
  function fullBatch(text: string, count: number, format: 'plain' | 'markdown') {
    const chars = Math.floor(materialSectionLimits.batchChars / count)
    const sections = Array.from({ length: count }, (_, index) => ({
      id: newId(), locator: `Section ${index + 1}`, text: text.repeat(Math.ceil(chars / text.length)).slice(0, chars).trim(), format,
    }))
    expect(sectionBatches(sections)).toHaveLength(1)
    const body = JSON.stringify({ save: newId(), from: 0, sections, last: false })
    expect(body.length).toBeLessThanOrEqual(materialBatchBodyBytes)
    return body
  }

  it.each([
    ['English, one section', 'The windings of a transformer set its voltage ratio and its current ratio, and the core carries the flux. ', 1, 'plain'],
    ['English, many sections', 'The windings of a transformer set its voltage ratio and its current ratio, and the core carries the flux. ', materialSectionLimits.batchSections, 'plain'],
    ['Chinese, one section', '变压器的绕组决定其电压比和电流比，铁芯承载磁通。', 1, 'plain'],
    ['Markdown, one section', `| Quantity | Primary | Secondary |\n|---|---|---|\n| Turns | $N_p$ | $N_s$ |\n\n${markdown}\n\n`, 1, 'markdown'],
  ] as const)('%s', (name, text, count, format) => {
    const body = fullBatch(text, count, format)
    reported(`section batch (${name})`, body.length, cpu(save(body)))
  })
})

describe('the largest practice-set batch', () => {
  /** The route's synchronous work: the batch read and validated, and each question's view and search terms as rows. */
  const save = (body: string) => () => {
    const { questions } = practiceSetBatch.parse(JSON.parse(body))
    return JSON.stringify(questions.map(({ id, position, item }) => {
      const view = itemView(item)
      return { id, position, item, view, terms: questionTerms(view) }
    }))
  }
  const request = (questions: unknown[]) => ({ collectionId: newId(), title: 'Largest batch', examOnly: false, revision: 0, questions, moved: [], removed: [] })

  it.each([
    ['short choices', (index: number) => ({ id: newId(), position: index, item: {
      prompt: `What is constant in a series circuit, case ${index}?`, explanation: 'One path carries one current.',
      interaction: { kind: 'choice', multiple: false, options: [{ text: 'Current', correct: true }, { text: 'Voltage', correct: false }] },
    } })],
    ['long prompts', (index: number) => ({ id: newId(), position: index, item: {
      prompt: markdown.repeat(20), explanation: markdown.repeat(10),
      interaction: { kind: 'choice', multiple: true, options: Array.from({ length: 6 }, (_, option) => ({ text: `Option ${option} ${markdown}`, correct: option % 2 === 0 })) },
    } })],
  ])('of %s', (name, question) => {
    const body = filled(requestBodyLimits.practiceSet, question, request, practiceSetLimits.batchQuestions)
    reported(`practice-set batch (${name})`, body.length, cpu(save(body)))
  })
})

describe('the largest board save', () => {
  // The items route's body (`itemsBody` in learning/routes.ts).
  const schema = withinPlotBudget(body => body.put,
    z.strictObject({ revision: revisionField, ...boardChangesFields }).refine(changesEachItemOnce))
  /** The route's synchronous work: the body read and validated, and the item rows bound to the save's statements. */
  const save = (body: string) => () => itemWrites(env.DB, newId(), newId(), schema.parse(JSON.parse(body)))
  const request = (put: BoardItem[]) => ({ revision: 0, put, remove: [] })
  const box = { x: 10, y: 10, width: 900, height: 600 }
  const note = (): BoardItem => ({ id: newId(), kind: 'note', box, text: 'A note', color: 'yellow' })

  it.each([
    ['long pen strokes', (): BoardItem => ({ id: newId(), kind: 'stroke', box, color: 'ink',
      points: Array.from({ length: 600 }, (_, index) => Number(((index * 37) % 10000 / 100).toFixed(2))) })],
    ['small notes', note],
    ['plots of long expressions as far as one save takes them, and notes', plotsThenFiller((): BoardItem => ({ id: newId(), box, ...plotOf(20, 24) }), note)],
  ])('of %s', (name, item) => {
    const body = filled(requestBodyLimits.board, item, request)
    reported(`board save (${name})`, body.length, cpu(save(body)))
  })
})

describe('the largest image an agent sends through MCP', () => {
  it('is read, decoded, recognised and hashed within the budget', () => {
    // Bytes that do not compress, as an image's do not, behind a PNG signature.
    const image = Uint8Array.from({ length: agentRequestLimits.imageBytes }, (_, index) => (index * 2_654_435_761 >>> 13) & 0xff)
    image.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
    const body = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call',
      params: { name: 'upload_lesson_image', arguments: { lectureId: newId(), image: toBase64(image) } } })
    /**
     * `upload_lesson_image`'s work before the image streams to R2: the request read, the tool's input checked, the image
     * decoded, its type found and its SHA-256 taken (`digest`, which hashes as it is called).
     */
    const upload = () => {
      const bytes = fromBase64(inlineLessonImage.parse(JSON.parse(body).params.arguments).image)
      expect(rasterImageContentType(bytes)).toBe('image/png')
      return digest(bytes)
    }
    reported('MCP image', body.length, cpu(upload))
  })
})

describe('the largest animation an agent sends through MCP', () => {
  it('is read, checked, serialized and hashed within the budget', () => {
    // A Lottie as dense in objects and numbers as an exported one: shape layers of keyframed paths, up to the inline limit.
    const keyframe = (t: number) => ({ t, s: [{ i: [[0, 0], [1.5, -2.25]], o: [[-1.5, 2.25], [0, 0]], v: [[t, 12.5], [t + 40.25, 80.75]], c: false }] })
    const layer = (index: number) => ({ ddd: 0, ind: index, ty: 4, nm: `Shape ${index}`, sr: 1, ip: 0, op: 120, st: 0, bm: 0,
      ks: { o: { a: 0, k: 100 }, r: { a: 0, k: 0 }, p: { a: 0, k: [256, 256, 0] }, a: { a: 0, k: [0, 0, 0] }, s: { a: 0, k: [100, 100, 100] } },
      shapes: [{ ty: 'sh', ks: { a: 1, k: Array.from({ length: 12 }, (_, t) => keyframe(t * 10)) } }, { ty: 'st', c: { a: 0, k: [0.2, 0.4, 0.6, 1] }, w: { a: 0, k: 4 } }] })
    const animation = { v: '5.7.4', fr: 30, ip: 0, op: 120, w: 512, h: 512, layers: [] as object[] }
    while (JSON.stringify(animation).length < agentRequestLimits.animationBytes - 4_000) animation.layers.push(layer(animation.layers.length + 1))
    const body = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call',
      params: { name: 'upload_lesson_animation', arguments: { lectureId: newId(), animation } } })
    /** `upload_lesson_animation`'s work before the file streams to R2: the request read, the animation checked, serialized and hashed. */
    const upload = () => {
      const { animation: checked } = inlineLessonAnimation.parse(JSON.parse(body).params.arguments)
      const bytes = new TextEncoder().encode(JSON.stringify(checked)) as Uint8Array<ArrayBuffer>
      expect(bytes.byteLength).toBeLessThanOrEqual(agentRequestLimits.animationBytes)
      return digest(bytes)
    }
    reported('MCP animation', body.length, cpu(upload))
  })
})

describe('a round of lesson narration with word times', () => {
  it('is decoded, and its words found in what they say, within the budget', () => {
    // The longest clip in Han characters, the most a round says: two minutes of speech, in events of three seconds that
    // each repeat every character timed before them, as Fish Audio sends it.
    const [seconds, every, bytesPerSecond] = [120, 3, 8_000]
    const text = Array.from({ length: narrationLimits.clipChars }, (_, index) => String.fromCodePoint(0x4e00 + index)).join('')
    expect(new TextEncoder().encode(text).length).toBe(narrationLimits.textBytes)
    const pace = seconds / text.length
    const words = [...text].map((character, index) => ({ text: character, start: index * pace, end: (index + 0.8) * pace }))
    const piece = toBase64(new Uint8Array(bytesPerSecond * every).map((_, index) => index * 37) as Uint8Array<ArrayBuffer>)
    const body = Array.from({ length: seconds / every }, (_, index) => {
      const until = (index + 1) * every
      return `event: message\ndata: ${JSON.stringify({ audio_base64: piece, content: text, chunk_seq: 0, chunk_audio_offset_sec: 0,
        alignment: { audio_duration: until, segments: words.filter(word => word.end <= until) } })}\n\n`
    }).join('')
    const read = () => {
      const { times } = timedSpeechOf(text, body)
      expect(new TextEncoder().encode(encodeClipTimes(times!)).length).toBeLessThan(r2MetadataBytes)
    }
    reported('narration round', body.length, cpu(read))
  })
})
