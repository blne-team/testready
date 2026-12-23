import assert from 'node:assert/strict'
import { test } from 'node:test'
import { runnerImport } from 'vite'
import { boardObjectLimits, lessonDocument, newId, readIllustration } from '@testready/shared'

const load = async path => (await runnerImport(path, {
  configFile: false, root: `${import.meta.dirname}/..`, resolve: { alias: { '@': `${import.meta.dirname}/../src` } },
})).module
const { figureAlt, withFigures } = await load('/src/features/learning/authoring/figurePages.ts')
const { figuresOf, lectureFile } = await load('/src/features/learning/authoring/figureSources.ts')
const { svgIllustration } = await load('/src/ui/svgFigure.ts')
const { storedAnimation, StoredAnimationError } = await load('/src/ui/animation.ts')

const svgFile = text => new Blob([text], { type: 'image/svg+xml' })

/** An editor's export: a style sheet with classes, editor namespaces and metadata, a size and no viewBox, named parts. */
const exported = `<?xml version="1.0" encoding="UTF-8" standalone="no"?>
<!-- Created with an editor -->
<svg xmlns="http://www.w3.org/2000/svg" xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape"
  xmlns:sodipodi="http://sodipodi.sourceforge.net/DTD/sodipodi-0.dtd" xmlns:xlink="http://www.w3.org/1999/xlink"
  width="400" height="200" version="1.1" sodipodi:docname="motor.svg">
  <title>Motor on its base</title>
  <metadata><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"/></metadata>
  <sodipodi:namedview id="namedview7" inkscape:zoom="1.5"/>
  <style>.casing { fill: url(#steel); stroke: #222; stroke-width: 2 } .label { font-size: 24px; fill: #fff }</style>
  <defs>
    <linearGradient id="steel" x1="0" x2="0" y1="0" y2="1">
      <stop id="stop12" offset="0" style="stop-color:#cfd8dc"/><stop id="stop14" offset="1" style="stop-color:#607d8b"/>
    </linearGradient>
  </defs>
  <g id="motor" inkscape:label="Motor" inkscape:groupmode="layer" data-name="motor">
    <rect id="casing" class="casing" x="40.123456" y="40" width="220" height="110" rx="12" aria-label="casing"/>
    <circle id="shaft" cx="300" cy="95" r="18" style="fill:#90a4ae;stroke:#222;stroke-width:2"/>
    <text id="name" class="label" x="150" y="105" text-anchor="middle">M</text>
  </g>
  <path id="2bad" d="M 10 180 L 390 180" stroke="#222" stroke-width="4"/>
</svg>`

test('an editor’s SVG becomes an illustration: styles as attributes, editor data gone, its parts and title kept', async () => {
  const figure = await svgIllustration(svgFile(exported))
  assert.ok(figure)
  assert.equal(figure.title, 'Motor on its base')
  const read = readIllustration(figure.svg)
  assert.ok(read, 'the lesson’s own reader accepts it')
  assert.match(figure.svg, /viewBox="0 0 400 200"/)
  // An id a lesson cannot use ("2bad") takes a new name; an id on a stop names nothing.
  assert.deepEqual([...read.parts.keys()].sort(), ['casing', 'motor', 'n1', 'name', 'shaft'])
  assert.doesNotMatch(figure.svg, /sodipodi|inkscape|metadata|class=|style=|stop12|2bad/)
  assert.match(figure.svg, /url\(#steel\)/)
})

test('clips, masks, filters, markers and reused symbols stay a drawing, their references renamed with their ids', async () => {
  const rich = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 200 100">
    <defs>
      <linearGradient id="_Linear_1_"><stop offset="0" stop-color="#fff"/><stop offset="1" stop-color="#000"/></linearGradient>
      <clipPath id="window"><circle cx="50" cy="50" r="40"/></clipPath>
      <mask id="fade"><rect width="200" height="100" fill="#fff"/><rect width="100" height="100" fill="#777"/></mask>
      <filter id="shadow"><feDropShadow dx="2" dy="2" stdDeviation="2" flood-opacity=".5"/></filter>
      <marker id="head" viewBox="0 0 10 10" refX="10" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z"/></marker>
      <symbol id="bolt" viewBox="0 0 10 10"><path d="M5 0L2 6h3l-1 4 4-6H5z" fill="gold"/></symbol>
    </defs>
    <rect id="plate" width="100" height="100" fill="url(#_Linear_1_)" clip-path="url(#window)" filter="url(#shadow)"/>
    <path id="wire" d="M110 50H190" stroke="#000" stroke-width="3" marker-end="url(#head)" mask="url(#fade)"/>
    <use id="spark" xlink:href="#bolt" x="140" y="10" width="30" height="30"/>
    <text id="caption" x="100" y="95" style="font: italic 700 12px/1.2 'Open Sans', sans-serif; fill: #333">Feed</text>
  </svg>`
  const figure = await svgIllustration(svgFile(rich))
  assert.ok(figure)
  const read = readIllustration(figure.svg)
  assert.ok(read)
  assert.deepEqual([...read.parts.keys()].sort(), ['caption', 'plate', 'spark', 'wire'])
  assert.match(figure.svg, /font-style="italic"/)
  assert.match(figure.svg, /font-weight="700"/)
  assert.doesNotMatch(figure.svg, /\sstyle=/)
  assert.match(figure.svg, /font-family="&quot;Open Sans&quot;,sans-serif"/)
  assert.doesNotMatch(figure.svg, /_Linear_1_|xlink/)
  assert.match(figure.svg, /href="#bolt"/)
})

test('an SVG that needs more than an illustration draws is left to be stored as a picture', async () => {
  const embedded = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><image href="data:image/png;base64,AAAA" width="10" height="10"/></svg>`
  const external = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><use href="other.svg#a"/></svg>`
  const animated = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10"><animate attributeName="x" to="5" dur="1s"/></rect></svg>`
  for (const svg of [embedded, external, animated, 'not a drawing']) assert.equal(await svgIllustration(svgFile(svg)), undefined)
})

test('figures become one page each after the lesson’s pages, a slide’s words as its alt text', async () => {
  const drawing = await svgIllustration(svgFile(exported))
  const figures = [
    { kind: 'image', media: newId(), alt: figureAlt('Ohm’s law\n\nV = I R', 'Deck 1/2') },
    { kind: 'image', media: newId(), alt: figureAlt('  ', 'Deck 2/2') },
    { kind: 'illustration', id: newId(), svg: drawing.svg, alt: figureAlt(drawing.title, 'motor') },
  ]
  const lesson = lessonDocument.parse(withFigures(undefined, figures, 'en'))
  assert.equal(lesson.lang, 'en')
  assert.deepEqual(lesson.pages.map(page => page.objects[0].kind), ['image', 'image', 'illustration'])
  assert.deepEqual(lesson.pages.map(page => page.objects[0].alt), ['Ohm’s law V = I R', 'Deck 2/2', 'Motor on its base'])
  const more = lessonDocument.parse(withFigures({ ...lesson, lang: 'fr' }, figures.slice(2).map(figure => ({ ...figure, id: newId() })), 'en'))
  assert.equal(more.lang, 'fr')
  assert.equal(more.pages.length, 4)
})

test('a long text is cut between words within the alt text limit', () => {
  const alt = figureAlt('word '.repeat(boardObjectLimits.altChars), 'Deck')
  assert.ok(alt.length <= boardObjectLimits.altChars)
  assert.ok(alt.endsWith('word'))
})

test('a Lottie animation becomes a page that plays it, and one that loads from elsewhere is refused before it is stored', async () => {
  const lottie = { v: '5.7.4', fr: 30, ip: 0, op: 60, w: 400, h: 300, layers: [] }
  const stored = await storedAnimation(new Blob([JSON.stringify(lottie)]))
  assert.equal(stored.type, 'application/json')
  const lesson = lessonDocument.parse(withFigures(undefined, [{ kind: 'animation', media: newId(), alt: figureAlt('', 'Motor start') }], 'en'))
  assert.equal(lesson.pages[0].objects[0].kind, 'animation')
  assert.equal(lesson.pages[0].objects[0].alt, 'Motor start')
  const fetching = { ...lottie, assets: [{ id: 'img', u: '/images/', p: 'motor.png', e: 0 }] }
  for (const text of [JSON.stringify(fetching), 'not json']) {
    await assert.rejects(storedAnimation(new Blob([text])), StoredAnimationError)
  }
})

test('a file becomes pages by the source of its format, found by its name when it has no type', async () => {
  const read = async file => {
    const figures = []
    for await (const { figure, file: stored } of figuresOf(file, new AbortController().signal)) figures.push({ kind: figure.kind, alt: figure.alt, stored: stored?.kind })
    return figures
  }
  const lottie = JSON.stringify({ v: '5.7.4', fr: 30, ip: 0, op: 30, w: 320, h: 180, layers: [] })
  assert.deepEqual(await read(new File([lottie], 'Rotor turning.json')), [{ kind: 'animation', alt: 'Rotor turning', stored: 'animation' }])
  await assert.rejects(read(new File(['{}'], 'data.json')), /cannot be played/)
  assert.equal((await lectureFile(new File([lottie], 'rotor.json'))).kind, 'animation')
})
