import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import vue from '@vitejs/plugin-vue'
import { JSDOM } from 'jsdom'
import { createPinia } from 'pinia'
import { createServer } from 'vite'
import { createSSRApp, h } from 'vue'
import { renderToString } from 'vue/server-renderer'

/**
 * How material text reads (`src/ui/MaterialText.vue`, `plainMarkdown` in `src/ui/markdown.ts`): a Markdown section with
 * its tables and math rendered, a plain one (a PDF's) as written, and plain text taken onto the board as Markdown that
 * still reads as written.
 */
const root = `${import.meta.dirname}/..`
const { window } = new JSDOM('<!DOCTYPE html>', { url: 'http://localhost/' })
window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} })
for (const name of ['window', 'document', 'localStorage', 'Storage', 'navigator', 'DOMParser', 'Node', 'matchMedia']) {
  Object.defineProperty(globalThis, name, { value: window[name], configurable: true, writable: true })
}
// Only the Vue plugin: the app's styles and copied files play no part in what a component renders.
const server = await createServer({
  configFile: false, root, logLevel: 'error', appType: 'custom', plugins: [vue()], optimizeDeps: { noDiscovery: true },
  resolve: { alias: { '@': `${root}/src` } }, server: { middlewareMode: true, ws: false },
})
after(() => server.close())
const { default: MaterialText } = await server.ssrLoadModule('/src/ui/MaterialText.vue')
const { plainMarkdown, renderMarkdown } = await server.ssrLoadModule('/src/ui/markdown.ts')

/** The HTML of a section's text (`MaterialText` with `props`), on Vue's server renderer. */
const rendered = props => renderToString(createSSRApp({ render: () => h(MaterialText, props) }).use(createPinia()))

/** The HTML of a section once KaTeX, which loads on first use, has loaded. */
async function settled(props) {
  for (let tries = 0; tries < 100; tries++) {
    const html = await rendered(props)
    if (!html.includes('$')) return html
    await new Promise(resolve => setTimeout(resolve, 50))
  }
  assert.fail('KaTeX did not load')
}

/** The words HTML shows, its white space collapsed. */
const words = html => new JSDOM(html).window.document.body.textContent.replace(/\s+/g, ' ').trim()

test('a Markdown section shows its tables and equations', async () => {
  const html = await settled({ format: 'markdown', text: 'Ohm: $V = IR$.\n\n| Quantity | Unit |\n| --- | --- |\n| Voltage | V |\n\n$$P = VI$$' })
  const page = new JSDOM(html).window.document
  assert.deepEqual([...page.querySelectorAll('th, td')].map(cell => cell.textContent), ['Quantity', 'Unit', 'Voltage', 'V'])
  assert.equal(page.querySelectorAll('.katex').length, 2)
  assert.equal(page.querySelectorAll('.md-math-block .katex-display').length, 1)
})

test('a plain section, such as a PDF page, shows its "1." lines and asterisks as written', async () => {
  const text = '1. Charge is *conserved*.\n2. Current = charge / time\n# not a heading, $5 and $10'
  const html = await rendered({ format: 'plain', text })
  const page = new JSDOM(html).window.document
  assert.equal(page.querySelector('p').textContent, text)
  assert.equal(page.querySelectorAll('ol, em, h1, .katex').length, 0)
})

test('plain text taken onto the board as Markdown reads as written', async () => {
  const text = '1. Charge is *conserved* and _kept_.\n2) Q = I·t [in C]\n- not a list\n# not a heading\n> not a quote\n'
    + 'Costs $5 and $10, a|b, ==mark==, ~sub~, ^sup^, `code`, <https://example.org>, &amp; \\(x\\) and \\[y\\]\n    indented'
  const html = renderMarkdown(plainMarkdown(text), { copyLabel: 'Copy' })
  const page = new JSDOM(html).window.document
  // Only a bare web address becomes a link, which shows it as written.
  assert.deepEqual([...page.querySelectorAll('ol, ul, em, strong, h1, blockquote, table, mark, sub, sup, code, pre, a, [data-md-math]')].map(element => element.outerHTML),
    ['<a href="https://example.org" target="_blank" rel="noopener noreferrer">https://example.org</a>'])
  assert.equal(words(html), text.replace(/\s+/g, ' '))
})
