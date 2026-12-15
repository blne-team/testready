import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  learnerLesson, lessonBoardAt, lessonDocument, lessonQuestion, lessonQuestionIds, lessonLayoutWarnings, lessonPageText, lessonReachable, lessonSteps, reachedOnPage, type LessonDocument,
} from '../src/lesson.ts'
import { boardObjectLimits } from '../src/board-object.ts'
import { plotLimits } from '../src/plot.ts'
import { narrationLimits } from '../src/lesson.ts'
import { speechLimits, workerLimits } from '../src/limits.ts'

test('a narration clip is one speech request, and a round of clips fits a request\'s subrequests', () => {
  assert.ok(narrationLimits.clipChars <= speechLimits.textChars)
  assert.ok(narrationLimits.clipsPerRequest >= 1 && narrationLimits.clipsPerRequest * 3 < workerLimits.subrequests)
})

const lesson = () => ({
  version: 1, lang: 'en',
  pages: [
    {
      id: 'p1',
      regions: [{ id: 'fig', kind: 'figure', box: { x: 0, y: 0, width: 60, height: 100 } }, { id: 'notes', kind: 'flow', box: { x: 62, y: 0, width: 38, height: 100 } }],
      objects: [
        { id: 'title', region: 'notes', kind: 'heading', text: 'Title' },
        { id: 'line', region: 'fig', box: { x: 0, y: 0, width: 50, height: 50 }, kind: 'arrow', points: [0, 0, 100, 100] },
        { id: 'a', region: 'fig', box: { x: 10, y: 10, width: 30, height: 10 }, kind: 'label', text: 'A' },
        { id: 'b', region: 'fig', box: { x: 20, y: 15, width: 30, height: 10 }, kind: 'label', text: 'B' },
        { id: 'q', region: 'notes', kind: 'question', item: { prompt: 'Pick', interaction: { kind: 'choice', options: [
          { id: 'yes', text: 'Yes', correct: true, feedback: 'Right' }, { id: 'no', text: 'No', feedback: 'Not quite' },
        ] } } },
      ],
      steps: [
        { id: 's1', say: 'Start', ops: [{ op: 'add', id: 'title' }, { op: 'add', id: 'line' }] },
        { id: 's2', say: 'Labels', ops: [{ op: 'add', id: 'a' }, { op: 'add', id: 'b' }, { op: 'emphasize', id: 'title', mark: 'underline' }] },
        { id: 's3', say: 'Your turn', ops: [{ op: 'add', id: 'q' }], ask: 'q' },
        { id: 's4', say: 'Tidy up', ops: [{ op: 'erase', id: 'a' }] },
      ],
    },
    {
      id: 'p2',
      regions: [{ id: 'more', kind: 'flow', box: { x: 0, y: 0, width: 100, height: 100 } }],
      objects: [{ id: 'later', region: 'more', kind: 'text', text: 'Later' }],
      steps: [{ id: 's5', say: 'Next page', ops: [{ op: 'add', id: 'later' }] }],
    },
  ],
})

test('a lesson whose references all resolve is valid', () => {
  assert.equal(lessonDocument.safeParse(lesson()).success, true)
})

test('references to missing, repeated or misplaced things are refused with their path', () => {
  const broken = lesson()
  broken.pages[0]!.objects.push({ ...broken.pages[0]!.objects[0]! })
  broken.pages[0]!.objects[1] = { ...broken.pages[0]!.objects[1]!, region: 'notes' }
  broken.pages[0]!.steps[0]!.ops.push({ op: 'emphasize', id: 'a', mark: 'circle' })
  broken.pages[0]!.steps[2]!.ask = 'title'
  const messages = (lessonDocument.safeParse(broken).error?.issues ?? []).map(issue => `${issue.path.join('.')}: ${issue.message}`)
  assert.ok(messages.some(message => message.includes('"title" is used twice')))
  assert.ok(messages.some(message => message.startsWith('pages.0.objects.1.box') && message.includes('flow region has no box')))
  assert.ok(messages.some(message => message.startsWith('pages.0.steps.0.ops.2') && message.includes('not on the board yet')))
  assert.ok(messages.some(message => message.startsWith('pages.0.steps.2.ask')))
})

test('a step works only on the objects of its own page', () => {
  const crossing = lesson()
  crossing.pages[1]!.steps[0]!.ops.push({ op: 'emphasize', id: 'title', mark: 'underline' })
  const messages = (lessonDocument.safeParse(crossing).error?.issues ?? []).map(issue => `${issue.path.join('.')}: ${issue.message}`)
  assert.deepEqual(messages, ['pages.1.steps.0.ops.1: This page has no object "title"'])
})

test('steps play page by page, and the board keeps earlier pages as they were left', () => {
  const parsed = lessonDocument.parse(lesson()) as LessonDocument
  assert.deepEqual(lessonSteps(parsed).map(({ step, page, number, count }) => `${page}:${step.id}:${number}/${count}`),
    ['p1:s1:1/4', 'p1:s2:2/4', 'p1:s3:3/4', 'p1:s4:4/4', 'p2:s5:1/1'])
  assert.deepEqual(lessonBoardAt(parsed, 0), { applied: 0, visible: [], marks: {}, fresh: [], page: 'p1' })
  const second = lessonBoardAt(parsed, 2)
  assert.deepEqual(second.visible.sort(), ['a', 'b', 'line', 'title'])
  assert.deepEqual(second.marks, { title: [{ mark: 'underline' }] })
  assert.deepEqual(second.fresh, ['a', 'b'])
  const last = lessonBoardAt(parsed, 5)
  assert.equal(last.visible.includes('a'), false)
  assert.equal(last.visible.includes('title'), true)
  assert.equal(last.page, 'p2')
  assert.match(lessonPageText(parsed.pages[0]!, 4), /^Start\nTitle[\s\S]*Tidy up$/)
  assert.equal(lessonPageText(parsed.pages[1]!, 1), 'Next page\nLater')
})

test('a step can emphasize a tagged part of a formula, and a lesson can define macros for its formulas', () => {
  const tagged = lesson()
  tagged.pages[1]!.objects[0] = { id: 'later', region: 'more', kind: 'text', text: '$A = \\tfrac12 b\\,\\htmlData{part=height}{h}$' }
  tagged.pages[1]!.steps.push({ id: 's6', say: 'The height', ops: [{ op: 'emphasize', id: 'later', mark: 'circle', part: 'height' }] } as never)
  const parsed = lessonDocument.parse({ ...tagged, macros: { '\\R': '\\mathbb{R}' } }) as LessonDocument
  assert.deepEqual(lessonBoardAt(parsed, 6).marks.later, [{ mark: 'circle', part: 'height' }])
  tagged.pages[1]!.steps[1]!.ops[0] = { op: 'emphasize', id: 'later', mark: 'circle', part: 'base' } as never
  const messages = (lessonDocument.safeParse(tagged).error?.issues ?? []).map(issue => issue.path.join('.'))
  assert.deepEqual(messages, ['pages.1.steps.1.ops.0.part'])
  assert.equal(lessonDocument.safeParse({ ...lesson(), macros: { R: 'x' } }).success, false)
})

test('a step that asks a question holds the lesson until it is answered correctly', () => {
  const parsed = lessonDocument.parse(lesson()) as LessonDocument
  assert.equal(lessonReachable(parsed, () => false), 3)
  assert.equal(lessonReachable(parsed, question => question === 'q'), 5)
  assert.deepEqual(lessonQuestionIds(parsed), ['q'])
  assert.equal(lessonQuestion(parsed, 'q')?.item.prompt, 'Pick')
  assert.equal(lessonQuestion(parsed, 'title'), undefined)
})

test('learners get a lesson whose questions carry no key', () => {
  const parsed = lessonDocument.parse(lesson()) as LessonDocument
  const shown = learnerLesson(parsed).pages[0]!.objects.find(item => item.id === 'q')
  assert.deepEqual(shown?.kind === 'question' && shown.item, {
    prompt: 'Pick', interaction: { kind: 'choice', multiple: false, options: [{ id: 'yes', text: 'Yes' }, { id: 'no', text: 'No' }] },
  })
  assert.equal(lessonReachable(learnerLesson(parsed), () => false), 3)
  assert.equal(JSON.stringify(learnerLesson(parsed)).includes('Not quite'), false)
})

test('a step asks only a question of its page', () => {
  const asked = lesson()
  asked.pages[0]!.steps[2] = { ...asked.pages[0]!.steps[2]!, ask: 'title' }
  assert.deepEqual(lessonDocument.safeParse(asked).error?.issues.map(issue => issue.path.join('.')), ['pages.0.steps.2.ask'])
})

test('layout warnings name overlapping objects of one figure, but not drawings crossing them', () => {
  const warnings = lessonLayoutWarnings(lessonDocument.parse(lesson()) as LessonDocument)
  assert.deepEqual(warnings.map(warning => warning.ids), [['a', 'b']])
})

test('a lesson object needs words, an image its alt text or a decorative mark, and a drawing a figure region', () => {
  const broken = lesson()
  const objects = broken.pages[0]!.objects as Record<string, unknown>[]
  const media = '01a25000-0000-7000-8000-000000000001'
  objects.push({ id: 'blank', region: 'notes', kind: 'text', text: ' ' })
  objects.push({ id: 'picture', region: 'fig', box: { x: 60, y: 60, width: 30, height: 30 }, kind: 'image', media })
  objects.push({ id: 'ring', region: 'notes', kind: 'ellipse' })
  objects.push({ id: 'both', region: 'fig', box: { x: 60, y: 0, width: 30, height: 30 }, kind: 'image', media, alt: 'A coil', decorative: true })
  const messages = (lessonDocument.safeParse(broken).error?.issues ?? []).map(issue => `${issue.path.join('.')}: ${issue.message}`)
  assert.deepEqual(messages, [
    'pages.0.objects.5.text: This object has no words',
    'pages.0.objects.6.alt: An image needs alt text, or `decorative: true` when it only decorates',
    'pages.0.objects.7.region: A drawing belongs in a figure region',
    'pages.0.objects.8.alt: A decorative image has no alt text',
  ])
})

test('a lesson holds objects of any number and length within their kinds\' own bounds, and steps of any narration', () => {
  const large = lesson()
  const page = large.pages[0]!
  const objects = page.objects as Record<string, unknown>[]
  const steps = page.steps as { id: string; say: string; ops: { op: string; id: string }[] }[]
  for (let index = 0; index < 120; index++) {
    objects.push({ id: `t${index}`, region: 'notes', kind: 'text', text: 'x'.repeat(boardObjectLimits.textChars) })
    steps.push({ id: `s-t${index}`, say: 'Long narration. '.repeat(400), ops: [{ op: 'add', id: `t${index}` }] })
  }
  objects.push({ id: 'decor', region: 'fig', box: { x: 60, y: 0, width: 30, height: 30 }, kind: 'image', media: '01a25000-0000-7000-8000-000000000001', decorative: true })
  objects.push({ id: 'data', region: 'fig', box: { x: 0, y: 60, width: 30, height: 30 }, kind: 'plot', x: [0, 10], alt: 'Samples',
    graphs: [{ points: Array.from({ length: plotLimits.points }, (_, index) => [index / 500, Math.sin(index)]) }] })
  assert.equal(lessonDocument.safeParse(large).error, undefined)
  const pages = Array.from({ length: 60 }, (_, index) => ({ ...lesson().pages[0]!, id: `page${index}`,
    regions: [{ id: `r${index}`, kind: 'flow', box: { x: 0, y: 0, width: 100, height: 100 } }],
    objects: [{ id: `h${index}`, region: `r${index}`, kind: 'heading', text: 'Part' }],
    steps: [{ id: `step${index}`, say: '', ops: [{ op: 'add', id: `h${index}` }] }] }))
  assert.equal(lessonDocument.safeParse({ version: 1, lang: 'en', pages }).error, undefined)
})

test('board-layer kinds and board coordinates are refused on a page', () => {
  const misplaced = lesson()
  const objects = misplaced.pages[0]!.objects as Record<string, unknown>[]
  objects[2] = { ...objects[2], kind: 'note' }
  assert.equal(lessonDocument.safeParse(misplaced).success, false)
  const outside = lesson()
  ;(outside.pages[0]!.objects as Record<string, unknown>[])[2] = { ...outside.pages[0]!.objects[2], box: { x: 80, y: 10, width: 30, height: 10 } }
  assert.deepEqual(lessonDocument.safeParse(outside).error?.issues.map(issue => issue.path.join('.')), ['pages.0.objects.2.box'])
})

test('a plot belongs in a figure region, and the lesson reads as text only as far as the learner has reached', () => {
  const flowing = lesson()
  flowing.pages[1]!.objects.push({ id: 'curve', region: 'more', kind: 'plot', x: [0, 1], graphs: [{ fn: 'x' }] } as never)
  flowing.pages[1]!.steps[0]!.ops.push({ op: 'add', id: 'curve' })
  assert.ok(lessonDocument.safeParse(flowing).error?.issues.some(issue => issue.message === 'A plot belongs in a figure region'))
  const parsed = lessonDocument.parse(lesson())
  // Up to the unanswered question stop, which it asks: nothing after it, on its page or the next.
  const [first, second] = parsed.pages
  const blocked = lessonReachable(parsed, () => false)
  assert.equal(blocked, 3)
  assert.match(lessonPageText(first!, reachedOnPage(first!.steps.length, 0, blocked)), /^Start\nTitle\n\nLabels\nA\nB\n\nYour turn\nPick$/)
  assert.equal(reachedOnPage(second!.steps.length, first!.steps.length, blocked), 0)
  const answered = lessonReachable(parsed, question => question === 'q')
  assert.equal(answered, 5)
  assert.match(lessonPageText(first!, reachedOnPage(first!.steps.length, 0, answered), ['q']), /Your turn[^]*No[^]*Tidy up$/)
  assert.equal(lessonPageText(second!, reachedOnPage(second!.steps.length, first!.steps.length, answered)), 'Next page\nLater')
})

test('a page holds the expressions of one save\'s plots, and refuses more by name', () => {
  const fn = `${'1 + '.repeat((plotLimits.expressionChars - 1) / 4)}x`
  const plot = (id: string) => ({ id, region: 'fig', box: { x: 0, y: 0, width: 50, height: 50 }, kind: 'plot', x: [-5, 5],
    graphs: Array.from({ length: plotLimits.graphs }, () => ({ fn })) })
  const withPlots = (...ids: string[]) => {
    const page = lesson().pages[0]!
    return { ...lesson(), pages: [{ ...page, objects: [...page.objects, ...ids.map(plot)], steps: [...page.steps, { id: 'plots', say: '', ops: ids.map(id => ({ op: 'add', id })) }] }] }
  }
  assert.equal(lessonDocument.safeParse(withPlots('one')).error, undefined)
  const refused = lessonDocument.safeParse(withPlots('one', 'two')).error?.issues.find(issue => issue.code === 'custom' && issue.params?.limit)
  assert.deepEqual((refused as { params?: unknown } | undefined)?.params, { limit: 'plot_expressions_too_long' })
})
