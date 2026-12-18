import { SaxesParser } from 'saxes'
import { lessonId, motions, type Motion } from './board-object.ts'
import { authoredIdChars } from './ids.ts'

/** Static SVG as a small tree of drawing instructions. A course never supplies markup to the DOM. */
export interface IllustrationNode {
  tag: string
  attributes: Record<string, string>
  children: (IllustrationNode | string)[]
}
export const illustrationLimits = { chars: 48_000, elements: 800, depth: 24 } as const
const shapes = ['rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon', 'path']
/** Elements drawn where they stand. Named, each is a part a lesson marks and moves. */
const drawn = new Set([...shapes, 'g', 'text', 'use'])
/** Strokes a trace can follow. Every other named part moves as a whole. */
const traceable = new Set(['line', 'polyline', 'path'])
export const illustrationPartMotion = (tag: string): Motion => traceable.has(tag) ? motions.strokes : motions.moves
/** Definitions, drawn only through a local reference, by the kinds of reference that may name them. */
const definitions: Readonly<Record<string, 'paint' | 'clip' | 'mask' | 'filter' | 'marker' | 'symbol'>> = {
  linearGradient: 'paint', radialGradient: 'paint', pattern: 'paint',
  clipPath: 'clip', mask: 'mask', filter: 'filter', marker: 'marker', symbol: 'symbol',
}
/** Whether an element `tag` may carry an id: a drawn element (a part when it stands outside the definitions) or a definition. */
export const illustrationIdHolder = (tag: string) => drawn.has(tag) || tag in definitions
const described = ['title', 'desc']
/** What a container holds: drawing, its definitions and their descriptions. */
const content = new Set([...drawn, ...described, 'defs', ...Object.keys(definitions)])
const primitives = new Set([
  'feBlend', 'feColorMatrix', 'feComponentTransfer', 'feComposite', 'feDisplacementMap', 'feDropShadow', 'feFlood',
  'feGaussianBlur', 'feMerge', 'feMorphology', 'feOffset', 'feTile', 'feTurbulence',
])
/** The children each element may hold; an element not listed holds none (a shape, a stop, most filter primitives). */
const children: Readonly<Record<string, ReadonlySet<string>>> = {
  svg: content, g: content, defs: content, symbol: content, marker: content, pattern: content, mask: content,
  clipPath: new Set([...shapes, 'text', 'use', ...described]),
  linearGradient: new Set(['stop']), radialGradient: new Set(['stop']),
  filter: new Set([...primitives, ...described]),
  feMerge: new Set(['feMergeNode']), feComponentTransfer: new Set(['feFuncR', 'feFuncG', 'feFuncB', 'feFuncA']),
  text: new Set(['tspan', 'textPath']), tspan: new Set(['tspan']), textPath: new Set(['tspan']),
}
/** Elements whose character data is part of the drawing. */
const worded = new Set(['text', 'tspan', 'textPath', ...described])
/**
 * Presentation and geometry attributes. Values are data: nothing here loads a resource or runs anything, except the
 * references below, which must name a definition of the same drawing.
 */
const attributes = new Set([
  'id', 'transform', 'transform-origin', 'd', 'points', 'x', 'y', 'dx', 'dy', 'width', 'height', 'r', 'rx', 'ry', 'cx',
  'cy', 'x1', 'x2', 'y1', 'y2', 'fx', 'fy', 'fr', 'viewBox', 'preserveAspectRatio', 'overflow', 'display', 'visibility',
  'opacity', 'color', 'fill', 'fill-opacity', 'fill-rule', 'stroke', 'stroke-width', 'stroke-linecap', 'stroke-linejoin',
  'stroke-miterlimit', 'stroke-dasharray', 'stroke-dashoffset', 'stroke-opacity', 'paint-order', 'vector-effect',
  'shape-rendering', 'clip-path', 'clip-rule', 'mask', 'filter', 'marker-start', 'marker-mid', 'marker-end', 'href',
  'offset', 'stop-color', 'stop-opacity', 'gradientUnits', 'gradientTransform', 'spreadMethod', 'patternUnits',
  'patternContentUnits', 'patternTransform', 'clipPathUnits', 'maskUnits', 'maskContentUnits', 'markerUnits',
  'markerWidth', 'markerHeight', 'refX', 'refY', 'orient', 'font-size', 'font-weight', 'font-family', 'font-style',
  'text-anchor', 'dominant-baseline', 'baseline-shift', 'letter-spacing', 'word-spacing', 'text-decoration',
  'textLength', 'lengthAdjust', 'startOffset', 'rotate', 'filterUnits', 'primitiveUnits', 'color-interpolation-filters',
  'in', 'in2', 'result', 'stdDeviation', 'flood-color', 'flood-opacity', 'operator', 'k1', 'k2', 'k3', 'k4', 'mode',
  'type', 'values', 'tableValues', 'slope', 'intercept', 'amplitude', 'exponent', 'radius', 'scale',
  'xChannelSelector', 'yChannelSelector', 'baseFrequency', 'numOctaves', 'seed', 'stitchTiles',
])
/** Whether the vocabulary draws attribute `name`, so a style declaration of that name can be written as one. */
export const illustrationAttribute = (name: string) => attributes.has(name)
/** Attributes that name a definition by `url(#id)`, and the kinds of definition each may name. */
const urlReferences: Readonly<Record<string, ReadonlySet<string>>> = {
  fill: new Set(['paint']), stroke: new Set(['paint']), 'clip-path': new Set(['clip']), mask: new Set(['mask']),
  filter: new Set(['filter']), 'marker-start': new Set(['marker']), 'marker-mid': new Set(['marker']), 'marker-end': new Set(['marker']),
}
/** The elements an `href="#id"` on each element may name: a use reuses a drawn element or a symbol. */
const hrefTargets: Readonly<Record<string, (tag: string) => boolean>> = {
  use: tag => drawn.has(tag) || tag === 'symbol',
  textPath: tag => tag === 'path',
  linearGradient: tag => definitions[tag] === 'paint' && tag !== 'pattern',
  radialGradient: tag => definitions[tag] === 'paint' && tag !== 'pattern',
  pattern: tag => tag === 'pattern',
}
/** Colours, and the attributes that take one. */
const paint = /^(?:#[\da-f]{3,8}|[a-z]+|(?:rgb|hsl)a?\([0-9.,% /+-]+\))$/i
const coloured = new Set(['fill', 'stroke', 'stop-color', 'flood-color', 'color'])
const localUrl = new RegExp(`^url\\(#(${authoredIdChars})\\)$`)
const localHref = new RegExp(`^#(${authoredIdChars})$`)

function invalid(): never { throw new Error('Unsupported illustration') }

/**
 * Parse the same vocabulary on the Worker and in the renderer: drawing, text, and the definitions it uses (gradients,
 * patterns, clips, masks, filters, markers and reused symbols), each reached by a local reference to a definition of the
 * right kind. Returns the tree and its parts, the named elements drawn where they stand, with their tags.
 */
export function readIllustration(svg: string) {
  if (svg.length > illustrationLimits.chars) return
  const parser = new SaxesParser()
  const stack: IllustrationNode[] = []
  const parts = new Map<string, string>()
  const tags = new Map<string, string>()
  const references: { id: string; admits: (tag: string) => boolean }[] = []
  let root: IllustrationNode | undefined
  let count = 0
  /** How many of the open elements are definitions or `defs`, whose content is not drawn where it stands. */
  let defined = 0
  parser.on('doctype', invalid)
  parser.on('cdata', invalid)
  parser.on('processinginstruction', invalid)
  parser.on('opentag', ({ name: tag, attributes: attrs }) => {
    if (++count > illustrationLimits.elements || stack.length >= illustrationLimits.depth) invalid()
    const parent = stack.at(-1)
    const node: IllustrationNode = { tag, attributes: {}, children: [] }
    if (parent) {
      if (!children[parent.tag]?.has(tag)) invalid()
      parent.children.push(node)
    } else {
      const box = attrs.viewBox?.trim().split(/[\s,]+/).map(Number)
      if (tag !== 'svg' || box?.length !== 4 || !box.every(Number.isFinite) || box[2]! <= 0 || box[3]! <= 0) invalid()
      root = node
    }
    for (const [key, value] of Object.entries(attrs)) {
      if (tag === 'svg' && key === 'xmlns' && value === 'http://www.w3.org/2000/svg') continue
      if (!attributes.has(key)) invalid()
      if (key === 'id') {
        if (!illustrationIdHolder(tag) || !lessonId.safeParse(value).success || tags.has(value)) invalid()
        tags.set(value, tag)
        if (drawn.has(tag) && !defined) parts.set(value, tag)
      } else if (key === 'href') {
        const id = localHref.exec(value)?.[1]
        const admits = hrefTargets[tag]
        if (!id || !admits) invalid()
        references.push({ id, admits })
      } else if (key in urlReferences) {
        const id = localUrl.exec(value)?.[1]
        const kinds = urlReferences[key]!
        if (id) references.push({ id, admits: target => kinds.has(definitions[target] ?? '') })
        else if (value !== 'none' && !(coloured.has(key) && paint.test(value))) invalid()
      } else if (coloured.has(key) && !paint.test(value)) invalid()
      node.attributes[key] = value
    }
    if (tag in definitions || tag === 'defs') defined++
    stack.push(node)
  })
  parser.on('text', text => {
    const parent = stack.at(-1)
    if (parent && worded.has(parent.tag)) parent.children.push(text)
    else if (text.trim()) invalid()
  })
  parser.on('closetag', ({ name }) => {
    if (name in definitions || name === 'defs') defined--
    stack.pop()
  })
  try {
    parser.write(svg).close()
  } catch { return }
  if (root && references.every(({ id, admits }) => tags.has(id) && admits(tags.get(id)!))) return { root, parts }
}

/** Each mount has its own definitions, including simultaneous phone and board views of the same page. */
export function illustrationAttributes(node: IllustrationNode, prefix: string) {
  const attrs = { ...node.attributes }
  for (const [key, value] of Object.entries(attrs)) {
    if (key === 'id') attrs.id = prefix + value
    else if (key === 'href') attrs.href = value.replace(localHref, `#${prefix}$1`)
    else if (key in urlReferences) attrs[key] = value.replace(localUrl, `url(#${prefix}$1)`)
  }
  return attrs
}
