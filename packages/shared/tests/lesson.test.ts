import { readFileSync } from 'node:fs'
import { lessonScene } from '../src/lesson-scene.ts'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  learnerLesson, lessonBoardAt, lessonDocument, lessonQuestion, lessonQuestionIds, lessonPageText, lessonReachable, lessonSteps, reachedOnPage, type LessonDocument,
} from '../src/lesson.ts'
import { lessonProblems } from '../src/lesson-checks.ts'
import { boardObjectLimits, stepWords } from '../src/board-object.ts'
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

test('a step read aloud one way is read as written in its caption', () => {
  const captioned = lesson()
  captioned.pages[1]!.steps[0]!.say = 'Rule eight dash one oh four'
  Object.assign(captioned.pages[1]!.steps[0]!, { caption: 'Rule 8-104' })
  const parsed = lessonDocument.parse(captioned) as LessonDocument
  const step = parsed.pages[1]!.steps[0]!
  assert.equal(stepWords(step), 'Rule 8-104')
  assert.equal(step.say, 'Rule eight dash one oh four')
  assert.equal(lessonPageText(parsed.pages[1]!, 1), 'Rule 8-104\nLater')
  assert.equal(stepWords(parsed.pages[0]!.steps[0]!), 'Start')
  Object.assign(captioned.pages[1]!.steps[0]!, { caption: '  ' })
  assert.equal(lessonDocument.safeParse(captioned).success, false)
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

test('motion resolves visible figure objects after the step and rejects bad targets, intervals and values', () => {
  const cue = { object: 'line', at: 0, until: 1, track: 'trace', from: 0, to: 1 }
  const parse = (...cues: unknown[]) => {
    const doc = lesson()
    Object.assign(doc.pages[0]!.steps[0]!, { cues })
    return lessonDocument.safeParse(doc)
  }
  assert.ok(parse(cue).success)
  for (const object of ['missing', 'a', 'title', 'q']) {
    assert.deepEqual(parse({ ...cue, object }).error?.issues[0]?.path, ['pages', 0, 'steps', 0, 'cues', 0])
  }
  for (const changes of [{ until: 0 }, { to: 1.1 }, { at: -1 }, { track: 'script' }, { pivot: [0, 0] }]) {
    assert.equal(parse({ ...cue, ...changes }).success, false)
  }
  assert.equal(parse(cue, cue).success, false)
  assert.ok(parse({ ...cue, until: .5 }, { ...cue, at: .5 }).success)
  assert.ok(parse(cue, { ...cue, track: 'opacity' }).success)
})

test('motion holds earlier poses, samples independent tracks, and erasing resets the object', () => {
  const doc = lesson()
  const steps = doc.pages[0]!.steps
  const turn = { object: 'line', track: 'rotate', at: .25, until: .75, from: 0, to: 90, pivot: [0, 50] }
  Object.assign(steps[0]!, { cues: [turn, { object: 'line', track: 'trace', at: 0, until: 1, from: 0, to: 1 }] })
  Object.assign(steps[1]!, { cues: [{ ...turn, from: 90, to: 0 }] })
  steps[3]!.ops.push({ op: 'erase', id: 'line' })
  const scene = lessonScene(learnerLesson(lessonDocument.parse(doc)))
  const at = (n: number, p: number) => scene.at(n, () => p).presentation('line')!()
  assert.deepEqual(at(1, .5), { rotate: 45, pivot: [0, 50], trace: .5 })
  assert.deepEqual(at(1, 1), at(2, 0))
  assert.equal(at(2, .5).rotate, 45)
  assert.deepEqual(at(2, 1), at(3, .6))
  assert.equal(scene.at(4, () => 1).presentation('line'), undefined)
  assert.equal(scene.at(0, () => 1).presentation('line'), undefined)
  assert.equal(at(1, .25).rotate, 0)
})

test('a control owns its targets while visible and can share a step with their addition or removal', () => {
  const doc = lessonDocument.parse(lesson())
  const page = doc.pages[0]!
  const link = { object: 'line', track: 'trace' as const, from: 0, to: 1 }
  const control: Extract<typeof page.objects[number], {kind: 'control'}> = { id: 'power', region: 'notes', kind: 'control', input: 'switch', text: 'Power', initial: 0,
    bindings: [link, { ...link, track: 'rotate', to: 90 }] }
  page.objects.push(control)
  page.steps[0]!.ops.unshift({ op: 'add', id: 'power' })
  const first = { ...link, object: 'power', track: 'value', at: 0, until: 1 }
  Object.assign(page.steps[0]!, { cues: [first] })
  const scene = lessonScene(learnerLesson(lessonDocument.parse(doc)))
  let time = .49
  const firstFrame = scene.at(1, () => time)
  const draw = firstFrame.presentation('line')!
  assert.equal(draw().trace, 0)
  time = .6
  assert.deepEqual(draw(), { trace: 1, rotate: 90, pivot: undefined })
  assert.equal(firstFrame.accepts('power', -1), false)
  assert.equal(firstFrame.accepts('power', 'on'), false)
  assert.equal(scene.at(0, () => 0).accepts('power', 1), false)

  const second = page.steps[1]!
  Object.assign(second, { cues: [{ ...link, at: 0, until: 1 }] })
  assert.equal(lessonDocument.safeParse(doc).success, false)
  Object.assign(second, { cues: undefined })
  page.objects.push({ ...control, id: 'other' })
  second.ops.push({ op: 'add', id: 'other' })
  assert.equal(lessonDocument.safeParse(doc).success, false)
  second.ops.unshift({ op: 'erase', id: 'power' })
  assert.equal(lessonDocument.safeParse(doc).success, true)
  second.ops.push({ op: 'erase', id: 'line' })
  assert.equal(lessonDocument.safeParse(doc).success, false)
  second.ops.push({ op: 'erase', id: 'other' })
  assert.equal(lessonDocument.safeParse(doc).success, true)
  control.bindings.push(link)
  assert.equal(lessonDocument.safeParse(doc).success, false)
})

test('a step points at objects on the board from a moment to its end, and never away from the question it asks', () => {
  const pointing = (focus: object[], more: object = {}) => {
    const doc = lessonDocument.parse(lesson())
    Object.assign(doc.pages[0]!.steps[0]!, { focus, ...more })
    return doc
  }
  const refused = (focus: object[], more?: object) => lessonDocument.safeParse(pointing(focus, more)).error?.issues.map(issue => (issue as { params?: { reason?: string } }).params?.reason)
  const doc = pointing([{ objects: ['line'], at: 0.5 }, { objects: [], at: 0.8 }])
  const scene = lessonScene(learnerLesson(lessonDocument.parse(doc)))
  assert.equal(scene.at(1, () => 0.4).focus(), undefined)
  assert.deepEqual(scene.at(1, () => 0.5).focus(), ['line'])
  assert.equal(scene.at(1, () => 0.9).focus(), undefined)
  assert.equal(scene.at(1, () => 0.4).unfinished(), true)
  // It goes with its step.
  assert.equal(scene.at(2, () => 0.5).focus(), undefined)
  assert.deepEqual(refused([{ objects: ['nowhere'] }]), ['object_missing'])
  assert.deepEqual(refused([{ objects: ['line'], at: 0.5 }, { objects: [], at: 0.2 }]), ['moment_order'])
  assert.deepEqual(refused([{ objects: ['line'], at: { said: 'never said' } }])?.includes('phrase_missing'), true)
})

test('scenario cues follow available actions, hold between steps and seek to the same state', () => {
  const source = readFileSync(new URL('fixtures/holding-circuit.lesson.json', import.meta.url), 'utf8')
  const doc = lessonDocument.parse(JSON.parse(source))
  assert.deepEqual(lessonProblems(doc), [])
  const scene = lessonScene(learnerLesson(doc))
  const sample = (count: number, position: number) => {
    const control = scene.at(count, () => position).control('starter')
    assert.ok(control?.kind === 'scenario')
    return control.state.id
  }
  assert.equal(sample(2, 0), 'idle')
  const fault = scene.at(2, () => 1, new Map([['starter', 'fault']]))
  assert.equal(fault.presentation('coil')!().opacity, .35)
  assert.equal(fault.presentation('hold')!().trace, 0)
  assert.equal(scene.at(2, () => 1).presentation('hold')!().trace, 1)
  assert.equal(sample(2, .08), 'pressed')
  assert.equal(sample(2, .43), 'running')
  assert.equal(sample(2, 1), sample(3, 0))
  assert.equal(sample(3, 1), 'idle')
  const cue = doc.pages[0]!.steps[1]!.cues![0]!
  assert.ok(cue.track === 'state')
  cue.to = 'running'
  assert.equal(lessonDocument.safeParse(doc).success, false)
  cue.to = 'pressed'
  cue.at = .43
  assert.equal(lessonDocument.safeParse(doc).success, false)
  cue.at = .08
  const starter = doc.pages[0]!.objects.at(-1)!
  assert.ok(starter.kind === 'scenario')
  starter.states[0]!.actions[0]!.to = 'missing'
  assert.equal(lessonDocument.safeParse(doc).success, false)
  starter.states.length = 0
  assert.equal(lessonDocument.safeParse(doc).success, false)
})
