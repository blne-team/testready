import { optimize } from 'svgo/browser'
import { illustrationAttribute, illustrationIdHolder, illustrationLimits, lessonId, readIllustration } from '@testready/shared'

type Plugin = NonNullable<NonNullable<Parameters<typeof optimize>[1]>['plugins']>[number]

/** Digits kept after the point in coordinates: a figure drawn across a page needs no finer step. */
const floatPrecision = 2
/**
 * Attributes that change nothing a figure draws: namespace declarations, XML attributes, a version, class names once the
 * styles they selected are written on the elements, and the markup of editors and assistive roles.
 */
const inert = /^(?:xmlns:.+|xml:.+|version|baseProfile|class|role|aria-.+|data-.+)$/

/**
 * The CSS `font` shorthand: a style and a weight, then a size, which always has a unit or is a keyword (with an optional
 * line height, which SVG text does not use), and the family, which a minifier may write with no space before its quote.
 */
const fontShorthand = /^(?:(.*?)\s+)?([\d.]+(?:px|pt|pc|em|rem|%|ex|ch|in|cm|mm|q)|(?:xx?-)?(?:small|large)|medium|smaller|larger)(?:\/(?:[\d.]+(?:[a-z]+|%)?|normal))?\s*(.+)$/i

/** The attributes the `font` shorthand `value` sets, or undefined when it sets one the vocabulary does not draw (a variant). */
function font(value: string): Record<string, string> | undefined {
  const [, lead = '', size, family] = fontShorthand.exec(value) ?? []
  if (!size || !family) return
  const attributes: Record<string, string> = { 'font-size': size, 'font-family': family }
  for (const word of lead.split(/\s+/).filter(Boolean)) {
    if (/^(?:italic|oblique)$/i.test(word)) attributes['font-style'] = word
    else if (/^(?:bold|bolder|lighter|\d{3})$/i.test(word)) attributes['font-weight'] = word
    else if (!/^normal$/i.test(word)) return
  }
  return attributes
}

/**
 * Declarations a style attribute still holds once SVGO has written what it can as attributes, the `font` shorthand among
 * them, become the attributes they set; a declaration the vocabulary does not draw stays in the style.
 */
const styleAttributes: Plugin = {
  name: 'styleAttributes',
  fn: () => ({
    element: {
      enter: node => {
        const style = node.attributes.style
        if (style === undefined) return
        const kept: string[] = []
        for (const declaration of style.split(';')) {
          const colon = declaration.indexOf(':')
          const name = declaration.slice(0, colon).trim().toLowerCase()
          const value = declaration.slice(colon + 1).replace(/!important\s*$/i, '').trim()
          if (colon < 0 || !name || !value) continue
          const set = name === 'font' ? font(value) : { [name]: value }
          if (set && Object.keys(set).every(illustrationAttribute)) Object.assign(node.attributes, set)
          else kept.push(declaration.trim())
        }
        if (kept.length) node.attributes.style = kept.join(';')
        else delete node.attributes.style
      },
    },
  }),
}

interface Element { type: 'element'; name: string; attributes: Record<string, string>; children: Node[] }
type Node = Element | { type: string }
const elements = function* walk(nodes: Node[]): Generator<Element> {
  for (const node of nodes) {
    if (node.type !== 'element') continue
    yield node as Element
    yield* walk((node as Element).children)
  }
}
const localUrl = /url\(#([^)]+)\)/g

/**
 * Ids name a figure's parts, which steps mark and cues move, and the definitions its paint, clips, masks, filters,
 * markers and reused symbols refer to. Each element that may carry one keeps its own when a lesson can use it, or takes a
 * new one (an editor's `_Linear_1_`, a repeat), and every reference follows; an id elsewhere names nothing a figure draws.
 */
const lessonNames: Plugin = {
  name: 'lessonNames',
  fn: () => ({
    root: {
      enter: root => {
        const all = [...elements(root.children as Node[])]
        const taken = new Set(all.map(node => node.attributes.id).filter(id => id !== undefined && lessonId.safeParse(id).success))
        const names = new Map<string, string>()
        let next = 0
        const fresh = () => {
          while (taken.has(`n${++next}`));
          taken.add(`n${next}`)
          return `n${next}`
        }
        for (const node of all) {
          for (const name of Object.keys(node.attributes)) if (inert.test(name)) delete node.attributes[name]
          const id = node.attributes.id
          if (id === undefined) continue
          if (!illustrationIdHolder(node.name)) {
            delete node.attributes.id
            continue
          }
          const name = !names.has(id) && lessonId.safeParse(id).success ? id : fresh()
          if (!names.has(id)) names.set(id, name)
          node.attributes.id = name
        }
        for (const node of all) {
          for (const [key, value] of Object.entries(node.attributes)) {
            if (key === 'href' && value.startsWith('#')) node.attributes.href = `#${names.get(value.slice(1)) ?? value.slice(1)}`
            else if (value.includes('url(#')) node.attributes[key] = value.replace(localUrl, (_url, id: string) => `url(#${names.get(id) ?? id})`)
          }
        }
      },
    },
  }),
}

/**
 * An SVG drawing written in the lesson's illustration vocabulary (`readIllustration`), so it stays sharp at any size and
 * its named elements are parts a lesson can mark and move. The drawing's styles become attributes, editors' data and
 * metadata go, links use `href`, numbers are rounded and the shapes simplified, with SVGO; its ids stay, as they name the
 * parts and the definitions its clips, masks, filters, markers and reused symbols are drawn from. Undefined when what is
 * left still uses more than the vocabulary draws (an embedded picture, an external resource, CSS a style attribute cannot
 * hold) or is larger than an illustration may be: such a drawing is stored as a picture instead.
 */
export async function svgIllustration(file: Blob): Promise<{ svg: string; title?: string } | undefined> {
  let svg: string
  try {
    svg = optimize(await file.text(), {
      multipass: true,
      floatPrecision,
      plugins: [
        {
          name: 'preset-default',
          params: {
            overrides: {
              cleanupIds: false,
              inlineStyles: { onlyMatchedOnce: false },
              removeHiddenElems: { opacity0: false },
              removeUnknownsAndDefaults: { keepDataAttrs: false, keepAriaAttrs: false, keepRoleAttr: false },
            },
          },
        },
        'convertStyleToAttrs',
        styleAttributes,
        'removeXlink',
        'removeDimensions',
        lessonNames,
      ],
    }).data
  } catch {
    return
  }
  if (svg.length > illustrationLimits.chars) return
  const read = readIllustration(svg)
  if (!read) return
  const title = read.root.children.find(node => typeof node !== 'string' && node.tag === 'title')
  const words = title && typeof title !== 'string' ? title.children.filter(node => typeof node === 'string').join(' ').trim() : ''
  return { svg, ...(words && { title: words }) }
}
