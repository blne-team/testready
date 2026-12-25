import assert from 'node:assert/strict'
import { test } from 'node:test'
import { JSDOM } from 'jsdom'
import { runnerImport } from 'vite'
import { strToU8, zipSync } from 'fflate'

// The renderer reads the deck's XML with the browser's parser, and DOMPurify binds to the window it finds as it loads.
const { window } = new JSDOM('<!DOCTYPE html>')
for (const name of ['window', 'document', 'DOMParser', 'XMLSerializer', 'Node', 'Element', 'HTMLElement', 'DocumentFragment', 'NodeFilter']) {
  Object.defineProperty(globalThis, name, { value: window[name], configurable: true, writable: true })
}
const { presentationSlides } = (await runnerImport('/src/ui/documents/slides.ts', {
  configFile: false, root: `${import.meta.dirname}/..`, resolve: { alias: { '@': `${import.meta.dirname}/../src` } },
})).module

const ns = {
  p: 'http://schemas.openxmlformats.org/presentationml/2006/main',
  a: 'http://schemas.openxmlformats.org/drawingml/2006/main',
  r: 'http://schemas.openxmlformats.org/officeDocument/2006/relationships',
  rels: 'http://schemas.openxmlformats.org/package/2006/relationships',
}
const rels = targets => `<Relationships xmlns="${ns.rels}">${targets.map(([id, type, target, mode]) =>
  `<Relationship Id="${id}" Type="${ns.r}/${type}" Target="${target}"${mode ? ` TargetMode="${mode}"` : ''}/>`).join('')}</Relationships>`
const escaped = text => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;')
/** A text box at the top left of a 960 × 540 slide, its words a run, linked to `link` when given. */
const textBox = (words, link) => `<p:sp><p:nvSpPr><p:cNvPr id="2" name="Text"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr>
  <p:spPr><a:xfrm><a:off x="457200" y="457200"/><a:ext cx="8229600" cy="914400"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr>
  <p:txBody><a:bodyPr/><a:p><a:r><a:rPr lang="en-US">${link ? '<a:hlinkClick r:id="rIdLink"/>' : ''}</a:rPr><a:t>${escaped(words)}</a:t></a:r></a:p></p:txBody></p:sp>`
/** A deck of one slide holding `body`, with the slide's own relationships `slideRels`. */
function deck(body, slideRels = []) {
  return zipSync(Object.fromEntries(Object.entries({
    '[Content_Types].xml': '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/><Override PartName="/ppt/slides/slide1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/></Types>',
    '_rels/.rels': rels([['rId1', 'officeDocument', 'ppt/presentation.xml']]),
    'ppt/presentation.xml': `<p:presentation xmlns:p="${ns.p}" xmlns:r="${ns.r}"><p:sldIdLst><p:sldId id="256" r:id="rId2"/></p:sldIdLst><p:sldSz cx="9144000" cy="5143500"/></p:presentation>`,
    'ppt/_rels/presentation.xml.rels': rels([['rId2', 'slide', 'slides/slide1.xml']]),
    'ppt/slides/slide1.xml': `<p:sld xmlns:p="${ns.p}" xmlns:a="${ns.a}" xmlns:r="${ns.r}"><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>${body}</p:spTree></p:cSld></p:sld>`,
    'ppt/slides/_rels/slide1.xml.rels': rels(slideRels),
  }).map(([path, text]) => [path, strToU8(text)]))).buffer
}

test('a slide is drawn as the deck lays it out, and what it holds as words stays words', async () => {
  const [slide] = await presentationSlides(deck(textBox('<img src=x onerror="window.ran = 1"><script>window.ran = 2</script> Ohm’s law')))
  // The deck's slide size (9144000 × 5143500 EMU) in pixels, which a viewer scales the slide by.
  assert.deepEqual([slide.width, slide.height], [960, 540])
  const shown = window.document.createElement('div')
  shown.innerHTML = slide.html
  assert.match(shown.textContent, /<img src=x onerror="window.ran = 1"><script>window.ran = 2<\/script> Ohm’s law/)
  assert.equal(shown.querySelectorAll('img, script').length, 0)
  assert.equal(window.ran, undefined)
  assert.ok(shown.querySelector('[style*="position"]'), 'shapes keep their places')
})

test('a slide links nowhere and loads nothing from elsewhere', async () => {
  const [{ html }] = await presentationSlides(deck(textBox('Click here', true), [['rIdLink', 'hyperlink', 'javascript:window.ran = 3', 'External']]))
  const shown = window.document.createElement('div')
  shown.innerHTML = html
  assert.equal(shown.querySelectorAll('a, [href]').length, 0)
  assert.doesNotMatch(html, /javascript:|https?:/i)
  assert.match(shown.textContent, /Click here/)
})
