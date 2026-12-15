import DOMPurify from 'dompurify'
import { shallowRef } from 'vue'
import type { HLJSApi } from 'highlight.js'
import type Katex from 'katex'
import type KatexPlugin from '@vscode/markdown-it-katex'
import { lessonPartAttribute, tutorImageSource } from '@testready/shared'
import MarkdownIt, { type Token } from 'markdown-it'
import footnote from 'markdown-it-footnote'
import taskLists from 'markdown-it-task-lists'
import mark from 'markdown-it-mark'
import sub from 'markdown-it-sub'
import sup from 'markdown-it-sup'

/**
 * Markdown → sanitized HTML for every AI-authored surface (chat replies,
 * question stems, options, answers and analyses).
 *
 * The feature set mirrors what a model actually emits: GFM (tables, task
 * lists, strikethrough, linkified bare URLs, footnotes), TeX math through
 * KaTeX, and highlighted code fences. Raw HTML stays literal (`html: false`),
 * so untrusted model output never enters the DOM before DOMPurify sees it.
 *
 * Math is rendered to a placeholder first and swapped in after sanitizing:
 * DOMPurify's MathML hardening strips `<semantics>`/`<annotation>` and would
 * leak raw TeX into the accessible tree. KaTeX output is generated locally
 * and trusts no HTML command but `\htmlData{part=…}`, which tags a part of a
 * formula with a `data-part` name, so it is safe to inject afterwards.
 *
 * KaTeX (with mhchem and the math parser) and highlight.js load on first use, as their own chunks: most text has neither
 * math delimiters nor a fenced code block with a language. Until a library arrives, math shows as written and code
 * unhighlighted; the loaded libraries live in shallow refs, so a component that rendered without them renders again.
 */

export interface MarkdownRenderOptions {
  /**
   * While a reply streams, math is left literal so half-finished TeX never flashes KaTeX errors, and code is not
   * highlighted, which would run again over the whole reply for every frame of it.
   */
  streaming?: boolean
  /** Localized copy-button chrome. */
  copyLabel: string
  tutorImages?: { imageLabel: string; linkLabel: string }
  /** TeX macros for every formula, such as a lesson's own. */
  macros?: Record<string, string>
  /** Classes for the tagged parts of formulas (`\htmlData{part=name}`), by part name, such as a lesson step's marks. */
  parts?: Readonly<Record<string, string>>
}

interface PendingMath {
  tex: string
  display: boolean
}

/** Languages whose fence content is a display-math formula rather than code. */
const MATH_FENCE_LANGS = new Set(['math', 'latex', 'tex', 'katex'])

/** `$…$`, `$$…$$`, `\(…\)`, `\[…\]` or a math fence: text that needs KaTeX. */
const MATH_DELIMITERS = /\$|\\[([]|^ {0,3}(?:`{3,}|~{3,})\s*(?:math|latex|tex|katex)\b/m

interface MathSupport {
  katex: typeof Katex
  plugin: typeof KatexPlugin
}

const highlighter = shallowRef<HLJSApi>()
const mathSupport = shallowRef<MathSupport>()
const mathEngines = shallowRef<{ settled: MarkdownEngine; inline: MarkdownEngine }>()
let highlighterLoading: Promise<void> | undefined
let mathLoading: Promise<void> | undefined

// A failed fetch leaves the text unhighlighted or the math as written, and the next render tries again.
function loadHighlighter() {
  highlighterLoading ??= import('highlight.js/lib/common')
    .then(module => { highlighter.value = module.default })
    .catch(() => { highlighterLoading = undefined })
}

function loadMath() {
  mathLoading ??= Promise.all([
    import('katex'), import('@vscode/markdown-it-katex'), import('katex/contrib/mhchem'), import('katex/dist/katex.min.css'),
  ])
    .then(([katex, plugin]) => {
      const math = { katex: katex.default, plugin: katexPlugin(plugin.default) }
      mathEngines.value = { settled: createEngine(math, true), inline: createEngine(math, false) }
      mathSupport.value = math
    })
    .catch(() => { mathLoading = undefined })
}

/**
 * `@vscode/markdown-it-katex` is CommonJS that sets `exports.default`. The production build imports CommonJS the way Node
 * does, so its `default` is that exports object and the plugin is its `default`; the dev server hands over the plugin.
 */
function katexPlugin(module: typeof KatexPlugin): typeof KatexPlugin {
  return (module as unknown as { default?: typeof KatexPlugin }).default ?? module
}

const PURIFY_OPTIONS = {
  USE_PROFILES: { html: true },
  ADD_ATTR: ['target', 'rel', 'loading', 'decoding', 'aria-label'],
}

interface MarkdownEngine {
  render(text: string, options: MarkdownRenderOptions): string
  renderInline(text: string, options: MarkdownRenderOptions): string
}

/**
 * GFM + math delimiters. `@vscode/markdown-it-katex` only understands `$…$`
 * and `$$…$$`, so {@link normalizeMathDelimiters} rewrites the
 * `\(…\)` / `\[…\]` forms many models prefer before parsing.
 */
function createEngine(math: MathSupport | undefined, withDiagrams: boolean): MarkdownEngine {
  const md = new MarkdownIt({
    html: false,
    linkify: true,
    breaks: true,
    typographer: false,
  })

  md.use(footnote)
  md.use(taskLists, { enabled: false, label: true, labelAfter: true })
  md.use(mark)
  md.use(sub)
  md.use(sup)

  const pending: PendingMath[] = []

  const mathPlaceholder = (tex: string, display: boolean): string => {
    const index = pending.push({ tex, display }) - 1
    return `<span data-md-math="${index}"${display ? ' data-md-display="1"' : ''}></span>`
  }

  if (math) {
    md.use(math.plugin, {
      throwOnError: false,
      enableBareBlocks: true,
    })
    // Replace every KaTeX renderer with a placeholder; the real formula is
    // injected after sanitization.
    md.renderer.rules.math_inline = (tokens, idx) =>
      mathPlaceholder(tokens[idx]?.content ?? '', false)
    md.renderer.rules.math_block = (tokens, idx) =>
      mathPlaceholder(tokens[idx]?.content ?? '', true)
    md.renderer.rules.math_inline_block = (tokens, idx) =>
      mathPlaceholder(tokens[idx]?.content ?? '', true)
    md.renderer.rules.math_inline_bare_block = (tokens, idx) =>
      mathPlaceholder(tokens[idx]?.content ?? '', true)
  }

  // Links leave the app: open externally, never expose the opener.
  md.renderer.rules.link_open = (tokens, idx, options, _env, self) => {
    const href = tokens[idx]?.attrGet('href') ?? ''
    if (!href.startsWith('#')) {
      tokens[idx]?.attrSet('target', '_blank')
      tokens[idx]?.attrSet('rel', 'noopener noreferrer')
    }
    return self.renderToken(tokens, idx, options)
  }

  const imageRule = md.renderer.rules.image
  md.renderer.rules.image = (tokens, idx, options, env, self) => {
    const tutor = (env as MarkdownRenderOptions)?.tutorImages
    if (tutor) {
      const token = tokens[idx]
      const image = tutorImageSource(token?.attrGet('src'))
      const alt = md.utils.escapeHtml(token?.content || tutor.imageLabel)
      if (!image) return alt
      const src = md.utils.escapeHtml(image.src)
      if (image.kind === 'link') {
        const label = token?.content ? alt : md.utils.escapeHtml(tutor.linkLabel)
        return `<a href="${src}" target="_blank" rel="noopener noreferrer">${label}</a>`
      }
      return `<img src="${src}" alt="${alt}" loading="lazy" decoding="async">`
    }
    tokens[idx]?.attrSet('loading', 'lazy')
    tokens[idx]?.attrSet('decoding', 'async')
    return imageRule
      ? imageRule(tokens, idx, options, env, self)
      : self.renderToken(tokens, idx, options)
  }

  // Wide tables scroll on their own instead of stretching the bubble.
  md.renderer.rules.table_open = () => '<div class="md-table-wrap"><table>\n'
  md.renderer.rules.table_close = () => '</table></div>\n'

  md.renderer.rules.fence = (tokens, idx, _options, env: MarkdownRenderOptions) => {
    const token = tokens[idx]
    if (!token) return ''
    const info = (token.info || '').trim()
    const lang = /^[\w+#.-]+/.exec(info)?.[0]?.toLowerCase() ?? ''
    const source = token.content

    if (math && MATH_FENCE_LANGS.has(lang)) return `${mathPlaceholder(source.trim(), true)}\n`
    if (withDiagrams && lang === 'mermaid') {
      return `<div class="md-mermaid" data-mermaid="${md.utils.escapeHtml(source.trim())}"></div>\n`
    }

    const escapedLang = lang.replace(/[^\w-]/g, '')
    const highlights = escapedLang && !MATH_FENCE_LANGS.has(escapedLang)
    // A streaming reply shows its code as written: it is highlighted once, when the reply has settled.
    const hljs = highlights && !env.streaming ? highlighter.value : undefined
    if (highlights && !highlighter.value) loadHighlighter()
    const grammar = hljs?.getLanguage(escapedLang) ? escapedLang : ''
    const body = hljs && grammar
      ? hljs.highlight(source, { language: grammar, ignoreIllegals: true }).value
      : md.utils.escapeHtml(source)

    const langBadge = escapedLang
      ? `<span class="md-code-lang">${md.utils.escapeHtml(escapedLang)}</span>`
      : ''
    return (
      '<div class="md-code-block">' +
      `<div class="md-code-head">${langBadge}` +
      '<button type="button" class="md-code-copy" data-code-copy>' +
      `${md.utils.escapeHtml(env.copyLabel)}</button>` +
      '</div>' +
      `<pre class="md-pre"><code class="hljs${grammar ? ` language-${grammar}` : ''}">${body}</code></pre>` +
      '</div>\n'
    )
  }

  const finalize = (html: string, options: MarkdownRenderOptions): string => {
    const sanitized = DOMPurify.sanitize(html, PURIFY_OPTIONS)
    return sanitized.replace(
      /<span data-md-math="(\d+)"(?: data-md-display="1")?><\/span>/g,
      (_match, rawIndex: string) => {
        const item = pending[Number(rawIndex)]
        if (!item || !math) return ''
        const formula = renderTex(math.katex, item.tex, item.display, options.macros, options.parts)
        return item.display ? `<span class="md-math-block">${formula}</span>` : formula
      },
    )
  }

  return {
    render(text, options) {
      pending.length = 0
      return finalize(md.render(normalizeMathDelimiters(text), options), options)
    },
    renderInline(text, options) {
      pending.length = 0
      return finalize(md.renderInline(normalizeMathDelimiters(text), options), options)
    },
  }
}

/** The only HTML a formula may carry: a `data-part` name on a part of it (`\htmlData{part=name}{...}`). */
const partName = /^[A-Za-z][A-Za-z0-9_-]*$/
const trustParts = (context: { command: string; attributes?: Record<string, string> }) => context.command === '\\htmlData' &&
  Object.entries(context.attributes ?? {}).every(([name, value]) => name === `data-${lessonPartAttribute}` && partName.test(value))

/** A tagged part as KaTeX renders `\htmlData{part=name}`: a span with its classes and its part name. */
const taggedPart = /<span class="([^"]*)" data-part="([^"]+)">/g

/**
 * KaTeX shows TeX it cannot parse as written, in its error colour, rather than throwing. Each render gets its own copy of
 * the macros, because KaTeX records definitions a formula makes in the object it is given. The tagged parts named in
 * `parts` take their classes as they render.
 */
function renderTex(katex: typeof Katex, source: string, displayMode: boolean, macros?: Record<string, string>, parts?: Readonly<Record<string, string>>): string {
  if (!source.trim()) return ''
  const html = katex.renderToString(source, { displayMode, throwOnError: false, strict: 'ignore', trust: trustParts, macros: { ...macros } })
  return parts ? html.replace(taggedPart, (tag, classes: string, name: string) =>
    Object.hasOwn(parts, name) ? `<span class="${classes} ${parts[name]}" data-part="${name}">` : tag) : html
}

const plain = { settled: createEngine(undefined, true), inline: createEngine(undefined, false) }

/** The engines for settled text: with math once KaTeX has loaded, which text with math delimiters starts. */
function settledEngines(text: string) {
  if (!MATH_DELIMITERS.test(text)) return plain
  if (!mathEngines.value) loadMath()
  return mathEngines.value ?? plain
}

/** Render model-authored Markdown to sanitized HTML for `v-html`. */
export function renderMarkdown(text: string, options: MarkdownRenderOptions): string {
  if (!text) return ''
  // Streaming text skips math and diagrams so half-finished TeX or diagram source never flashes errors.
  return options.streaming ? plain.inline.render(text, options) : settledEngines(text).settled.render(text, options)
}

const wordsParser = new MarkdownIt()

/**
 * Markdown as the words it reads as, for listening: its text and code as written, without markup, link targets or
 * images, each block on its own line.
 */
export function markdownWords(markdown: string): string {
  const words: string[] = []
  const collect = (tokens: Token[]) => {
    for (const token of tokens) {
      if (token.type === 'inline') collect(token.children ?? [])
      else if (['text', 'code_inline', 'fence', 'code_block'].includes(token.type)) words.push(token.content)
      else if (token.type === 'softbreak' || token.type === 'hardbreak' || token.block) words.push('\n')
    }
  }
  collect(wordsParser.parse(markdown, {}))
  return words.join('')
}

/** The characters `plainMarkdown` writes as character references, which no Markdown rule nor `normalizeMathDelimiters` reads. */
const literalReferences: Readonly<Record<string, string>> = { '\\': '&#92;', '[': '&#91;' }

/**
 * Plain text as Markdown that reads as written, as the board's text items take it: every character that is markup
 * anywhere in a line (emphasis, code, links, math, tables, the marks of `markdown-it-mark`, `-sub` and `-sup`, entities)
 * escaped, and a line's opening `#`, `>`, `-`, `+` and `1.` or `1)` too. A backslash and a `[` become character references,
 * since `\[` and `\(` open math to `normalizeMathDelimiters`; each line's indent goes, which would make it a code block.
 */
export const plainMarkdown = (text: string) => text.split('\n').map(line => line.trimStart()
  .replace(/[\\[`*_<$~^=|&]/g, character => literalReferences[character] ?? `\\${character}`)
  .replace(/^[#>+-]/, '\\$&')
  .replace(/^(\d+)([.)])/, '$1\\$2')).join('\n')

/** Render a single line (option text, short answer) without block wrappers. */
export function renderInlineMarkdown(text: string, options: MarkdownRenderOptions): string {
  if (!text) return ''
  return settledEngines(text).inline.renderInline(text, options)
}

/* ------------------------------------------------------------------ *
 * `\(…\)` / `\[…\]` compatibility
 * ------------------------------------------------------------------ */

/**
 * Rewrite backslash-delimited TeX into the dollar delimiters the parser
 * understands, skipping fenced code blocks so code samples stay intact.
 */
function normalizeMathDelimiters(source: string): string {
  const lines = source.split('\n')
  const out: string[] = []
  let fence: string | null = null
  let buffer: string[] = []

  const flush = () => {
    if (buffer.length === 0) return
    out.push(convertTextSegment(buffer.join('\n')))
    buffer = []
  }

  for (const line of lines) {
    const marker = /^\s{0,3}(`{3,}|~{3,})/.exec(line)?.[1] ?? null
    if (fence) {
      out.push(line)
      const trimmed = line.trim()
      if (
        marker &&
        marker[0] === fence[0] &&
        trimmed.length >= fence.length &&
        /^(`+|~+)$/.test(trimmed)
      ) {
        fence = null
      }
      continue
    }
    if (marker) {
      flush()
      fence = marker
      out.push(line)
      continue
    }
    buffer.push(line)
  }
  flush()
  return out.join('\n')
}

function convertTextSegment(text: string): string {
  let result = ''
  let last = 0
  const codeSpan = /(`+)([\s\S]*?)\1/g
  let match: RegExpExecArray | null
  while ((match = codeSpan.exec(text)) !== null) {
    result += convertDelimiters(text.slice(last, match.index))
    result += match[0]
    last = match.index + match[0].length
  }
  result += convertDelimiters(text.slice(last))
  return result
}

function convertDelimiters(segment: string): string {
  if (!segment.includes('\\(') && !segment.includes('\\[')) return segment
  return segment
    .replace(/(^|[^\\])\\\[([\s\S]+?)\\\]/g, (_match, prefix: string, body: string) => {
      return `${prefix}\n\n$$\n${body.trim()}\n$$\n\n`
    })
    .replace(/(^|[^\\])\\\(/g, (_match, prefix: string) => `${prefix}$`)
    .replace(/\\\)/g, () => '$')
}
