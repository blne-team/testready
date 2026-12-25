import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { after, test } from 'node:test'
import { JSDOM } from 'jsdom'
import { createServer } from 'vite'
import { strToU8, zipSync } from 'fflate'
import * as XLSX from 'xlsx'
import { materialSectionLimits, supportedLocales } from '@testready/shared'

/**
 * How the browser reads each document format into a material's sections (`src/ui/documents/documentText.ts`, `pdfText.ts`,
 * `ocr.ts`), on small documents built here: their structure, a deck's order and notes, equations, tables, images, the
 * splitting of documents without structure, and the offer and loading of text recognition for scanned PDF pages.
 */
const root = `${import.meta.dirname}/..`
const require = createRequire(import.meta.url)
const { window } = new JSDOM('')
for (const name of ['DOMParser', 'XMLSerializer', 'Node']) globalThis[name] = window[name]

// pdf.js asks for its legacy build in Node, and its worker by path; mammoth runs its browser build, and tesseract.js is
// the recording stand-in.
const server = await createServer({
  configFile: false, root, logLevel: 'error', appType: 'custom',
  server: { middlewareMode: true, ws: false }, optimizeDeps: { noDiscovery: true, include: [] },
  resolve: {
    alias: [
      { find: /^pdfjs-dist$/, replacement: 'pdfjs-dist/legacy/build/pdf.mjs' },
      { find: /^mammoth$/, replacement: `${root}/tests/fixtures/mammoth.mjs` },
      { find: /^tesseract\.js$/, replacement: `${root}/tests/fixtures/tesseract.mjs` },
    ],
  },
})
after(() => server.close())
const { readSections } = await server.ssrLoadModule('/src/ui/documents/documentText.ts')
await server.ssrLoadModule('/src/ui/documents/pdfText.ts')
const { GlobalWorkerOptions } = await import('pdfjs-dist/legacy/build/pdf.mjs')
GlobalWorkerOptions.workerSrc = require.resolve('pdfjs-dist/legacy/build/pdf.worker.min.mjs')
const { textRecognizer } = await server.ssrLoadModule('/src/ui/documents/ocr.ts')
const { ocrLanguages } = await server.ssrLoadModule('/src/ui/documents/ocrFiles.ts')
const tesseract = await server.ssrLoadModule('/tests/fixtures/tesseract.mjs')

const labels = {
  page: n => `Page ${n}`, slide: n => `Slide ${n}`, hiddenSlide: n => `Slide ${n} (hidden)`, notes: 'Speaker notes',
  image: alt => alt ? `[Image: ${alt}]` : '[Image]',
  lines: (from, to) => `Lines ${from}–${to}`, rows: (from, to) => `Rows ${from}–${to}`, records: (from, to) => `Records ${from}–${to}`,
}
const declined = { labels, offerRecognition: async () => false, recognizer: async () => assert.fail('recognition was not accepted') }
const read = (file, reading = declined) => readSections(file, reading, new AbortController().signal)
const zipped = (name, entries) => new File([zipSync(Object.fromEntries(Object.entries(entries).map(([path, text]) => [path, typeof text === 'string' ? strToU8(text) : text])))], name)
const pixel = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='), c => c.charCodeAt(0))

const ns = {
  p: 'http://schemas.openxmlformats.org/presentationml/2006/main',
  a: 'http://schemas.openxmlformats.org/drawingml/2006/main',
  r: 'http://schemas.openxmlformats.org/officeDocument/2006/relationships',
  m: 'http://schemas.openxmlformats.org/officeDocument/2006/math',
  w: 'http://schemas.openxmlformats.org/wordprocessingml/2006/main',
  rels: 'http://schemas.openxmlformats.org/package/2006/relationships',
}
const rels = targets => `<Relationships xmlns="${ns.rels}">${targets.map(([id, type, target]) =>
  `<Relationship Id="${id}" Type="${ns.r}/${type}" Target="${target}"/>`).join('')}</Relationships>`
/** E = mc², as Word and PowerPoint write it. */
const energy = `<m:oMath xmlns:m="${ns.m}"><m:r><m:t>E=m</m:t></m:r><m:sSup><m:e><m:r><m:t>c</m:t></m:r></m:e><m:sup><m:r><m:t>2</m:t></m:r></m:sup></m:sSup></m:oMath>`

test('a presentation is read in its deck order, hidden slides named so, each slide on its page with its notes, tables, pictures and equations', async () => {
  const shapes = body => `<p:cSld><p:spTree>${body}</p:spTree></p:cSld>`
  const text = (...paragraphs) => `<p:sp><p:txBody>${paragraphs.map(paragraph => `<a:p>${paragraph}</a:p>`).join('')}</p:txBody></p:sp>`
  const run = words => `<a:r><a:rPr lang="en-US"/><a:t>${words}</a:t></a:r>`
  const slide = (body, show = '') => `<p:sld xmlns:p="${ns.p}" xmlns:a="${ns.a}" xmlns:r="${ns.r}"${show}>${shapes(body)}</p:sld>`
  const placeholder = (type, body) => `<p:sp><p:nvSpPr><p:cNvPr id="2" name="${type}"/><p:cNvSpPr/><p:nvPr><p:ph type="${type}"/></p:nvPr></p:nvSpPr>${body}</p:sp>`
  const file = zipped('deck.pptx', {
    'ppt/presentation.xml': `<p:presentation xmlns:p="${ns.p}" xmlns:r="${ns.r}"><p:sldIdLst><p:sldId id="256" r:id="rId3"/><p:sldId id="257" r:id="rId2"/><p:sldId id="258" r:id="rId4"/></p:sldIdLst></p:presentation>`,
    'ppt/_rels/presentation.xml.rels': rels([['rId2', 'slide', 'slides/slide1.xml'], ['rId3', 'slide', 'slides/slide2.xml'], ['rId4', 'slide', 'slides/slide3.xml']]),
    // The deck's first slide is the file slide2.xml.
    'ppt/slides/slide2.xml': slide(text(run('Cells'), `${run('Mitochondria make ')}${run('ATP.')}`)
      + `<p:graphicFrame><a:graphic><a:graphicData><a:tbl><a:tr><a:tc><a:txBody><a:p>${run('Organelle')}</a:p></a:txBody></a:tc><a:tc><a:txBody><a:p>${run('Role')}</a:p></a:txBody></a:tc></a:tr>`
      + `<a:tr><a:tc><a:txBody><a:p>${run('Ribosome')}</a:p></a:txBody></a:tc><a:tc><a:txBody><a:p>${run('Makes proteins | peptides')}</a:p></a:txBody></a:tc></a:tr></a:tbl></a:graphicData></a:graphic></p:graphicFrame>`
      + '<p:pic><p:nvPicPr><p:cNvPr id="4" name="Picture 3" descr="A labelled cell"/></p:nvPicPr></p:pic>'),
    'ppt/slides/_rels/slide2.xml.rels': rels([['rId1', 'notesSlide', '../notesSlides/notesSlide7.xml']]),
    'ppt/notesSlides/notesSlide7.xml': `<p:notes xmlns:p="${ns.p}" xmlns:a="${ns.a}">${shapes(placeholder('sldImg', '')
      + placeholder('body', `<p:txBody><a:p>${run('Mention the Krebs cycle.')}</a:p></p:txBody>`)
      + placeholder('sldNum', `<p:txBody><a:p>${run('1')}</a:p></p:txBody>`))}</p:notes>`,
    'ppt/slides/slide1.xml': slide(text(run('Backup answers')), ' show="0"'),
    'ppt/slides/slide3.xml': slide(text(`${run('Energy: ')}<mc:AlternateContent xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006"><mc:Choice Requires="a14"><a14:m xmlns:a14="http://schemas.microsoft.com/office/drawing/2010/main"><m:oMathPara xmlns:m="${ns.m}">${energy}</m:oMathPara></a14:m></mc:Choice><mc:Fallback>${run('picture of the equation')}</mc:Fallback></mc:AlternateContent>`)),
  })
  assert.deepEqual(await read(file), [
    {
      locator: 'Slide 1',
      text: 'Cells\nMitochondria make ATP.\n\n| Organelle | Role |\n| --- | --- |\n| Ribosome | Makes proteins \\| peptides |\n\n[Image: A labelled cell]\n\nSpeaker notes\nMention the Krebs cycle.',
      format: 'markdown',
      page: 1,
    },
    { locator: 'Slide 2 (hidden)', text: 'Backup answers', format: 'markdown', page: 2 },
    { locator: 'Slide 3', text: 'Energy: $$E=mc^{2}$$', format: 'markdown', page: 3 },
  ])
})

test('a Word document keeps its paragraphs, its equations as LaTeX, its tables as Markdown tables and its images as their alt text', async () => {
  const paragraph = (body, style) => `<w:p>${style ? `<w:pPr><w:pStyle w:val="${style}"/></w:pPr>` : ''}${body}</w:p>`
  const run = words => `<w:r><w:t xml:space="preserve">${words}</w:t></w:r>`
  const cell = words => `<w:tc><w:p>${run(words)}</w:p></w:tc>`
  const file = zipped('notes.docx', {
    '[Content_Types].xml': '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
    '_rels/.rels': rels([['rId1', 'officeDocument', 'word/document.xml']]),
    'word/_rels/document.xml.rels': rels([['rId5', 'image', 'media/image1.png'], ['rId6', 'styles', 'styles.xml']]),
    'word/styles.xml': `<w:styles xmlns:w="${ns.w}"><w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/></w:style></w:styles>`,
    'word/media/image1.png': pixel,
    'word/document.xml': `<w:document xmlns:w="${ns.w}" xmlns:m="${ns.m}" xmlns:r="${ns.r}" xmlns:a="${ns.a}" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><w:body>`
      + paragraph(run('Energy'), 'Heading1')
      + paragraph(`${run('Mass and energy: ')}${energy}${run(' holds.')}`)
      + paragraph('<m:oMathPara><m:oMath><m:f><m:num><m:r><m:t>a</m:t></m:r></m:num><m:den><m:r><m:t>b</m:t></m:r></m:den></m:f></m:oMath></m:oMathPara>')
      + `<w:tbl><w:tr>${cell('Quantity')}${cell('Unit')}</w:tr><w:tr>${cell('Energy')}${cell('J')}</w:tr></w:tbl>`
      + paragraph('<w:r><w:drawing><wp:inline><wp:extent cx="9525" cy="9525"/><wp:docPr id="1" name="Picture 1" descr="A spring at rest"/><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:blipFill><a:blip r:embed="rId5"/></pic:blipFill></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>')
      + '</w:body></w:document>',
  })
  assert.deepEqual(await read(file), [{
    locator: 'Energy',
    text: 'Mass and energy: $E=mc^{2}$ holds.\n\n$$\\frac{a}{b}$$\n\n| Quantity | Unit |\n| --- | --- |\n| Energy | J |\n\n[Image: A spring at rest]',
    format: 'markdown',
  }])
})

test('an OpenDocument text keeps its headings, tables, formulas and image titles', async () => {
  const file = zipped('waves.odt', {
    'content.xml': '<office:document-content xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0" xmlns:draw="urn:oasis:names:tc:opendocument:xmlns:drawing:1.0" xmlns:svg="urn:oasis:names:tc:opendocument:xmlns:svg-compatible:1.0" xmlns:xlink="http://www.w3.org/1999/xlink"><office:body><office:text>'
      + '<text:h text:outline-level="1">Waves</text:h>'
      + '<text:p>Speed is<text:s/><draw:frame><draw:object xlink:href="./Object 1"/></draw:frame> in a medium.</text:p>'
      + '<table:table><table:table-row><table:table-cell><text:p>Quantity</text:p></table:table-cell><table:table-cell><text:p>Unit</text:p></table:table-cell></table:table-row>'
      + '<table:table-row><table:table-cell><text:p>Frequency</text:p></table:table-cell><table:table-cell><text:p>Hz</text:p></table:table-cell></table:table-row></table:table>'
      + '<text:p><draw:frame><draw:image xlink:href="Pictures/wave.png"/><svg:title>A transverse wave</svg:title></draw:frame></text:p>'
      + '</office:text></office:body></office:document-content>',
    'Object 1/content.xml': '<math xmlns="http://www.w3.org/1998/Math/MathML"><semantics><mrow><mi>v</mi><mo>=</mo><mi>f</mi><mi>λ</mi></mrow><annotation encoding="StarMath 5.0">v = f %lambda</annotation></semantics></math>',
  })
  const [section] = await read(file)
  assert.equal(section.locator, 'Waves')
  assert.equal(section.format, 'markdown')
  assert.match(section.text, /^Speed is \$v = f \\lambda\$ in a medium\.\n\n/)
  assert.ok(section.text.includes('| Quantity | Unit |\n| --- | --- |\n| Frequency | Hz |'))
  assert.ok(section.text.endsWith('[Image: A transverse wave]'))
  assert.ok(!section.text.includes('%lambda'), 'the formula editor’s own source is left out')
})

test('an EPUB book is read in spine order, its MathML as LaTeX, its tables as Markdown and its images as their alt text', async () => {
  const chapter = body => `<html xmlns="http://www.w3.org/1999/xhtml"><body>${body}</body></html>`
  const file = zipped('book.epub', {
    'META-INF/container.xml': '<container><rootfiles><rootfile full-path="OEBPS/book.opf"/></rootfiles></container>',
    'OEBPS/book.opf': '<package><manifest><item id="a" href="one.xhtml"/><item id="b" href="two.xhtml"/></manifest><spine><itemref idref="b"/><itemref idref="a"/></spine></package>',
    'OEBPS/two.xhtml': chapter('<h1>Forces</h1><p>Newton: <math xmlns="http://www.w3.org/1998/Math/MathML"><mi>F</mi><mo>=</mo><mi>m</mi><mi>a</mi></math>.</p><table><thead><tr><th>Force</th><th>Unit</th></tr></thead><tbody><tr><td>Weight</td><td>N</td></tr></tbody></table>'),
    'OEBPS/one.xhtml': chapter('<h1>Appendix</h1><p><img src="g.png" alt="A free-body diagram"/></p>'),
  })
  assert.deepEqual(await read(file), [
    { locator: 'Forces', text: 'Newton: $F = m a$.\n\n| Force | Unit |\n| --- | --- |\n| Weight | N |', format: 'markdown' },
    { locator: 'Appendix', text: '[Image: A free-body diagram]', format: 'markdown' },
  ])
})

test('an EPUB book keeps every chapter, wherever it is in the file and however its elements are closed', async () => {
  const book = (chapters, files) => zipped('book.epub', {
    'META-INF/container.xml': '<container><rootfiles><rootfile full-path="OEBPS/package/book.opf"/></rootfiles></container>',
    'OEBPS/package/book.opf': `<package><manifest>${chapters.map(([href, type = 'application/xhtml+xml'], index) => `<item id="c${index}" href="${href}" media-type="${type}"/>`).join('')}</manifest><spine>${chapters.map((_, index) => `<itemref idref="c${index}"/>`).join('')}</spine></package>`,
    ...files,
  })
  const chapter = (head, body) => `<?xml version="1.0"?><html xmlns="http://www.w3.org/1999/xhtml"><head>${head}</head><body>${body}</body></html>`
  const files = {
    'OEBPS/text/one 1.xhtml': chapter('<title/><script src="a > b.js"/>', '<h1>One</h1><p>First.<br/>Line &nbsp;two.</p><p><a id="x"/>After an anchor.</p>'),
    'OEBPS/package/two.xml': chapter('<title>Two</title>', '<h1>Two</h1><p>Second.</p>'),
  }
  assert.deepEqual((await read(book([['cover.svg', 'image/svg+xml'], ['../text/one%201.xhtml#start'], ['two.xml']], files))).map(({ locator, text }) => [locator, text]),
    [['One', 'First.\nLine two.\n\nAfter an anchor.'], ['Two', 'Second.']])
  // Part of a book is not passed off as the whole.
  await assert.rejects(read(book([['../text/one%201.xhtml'], ['gone.xhtml']], files)))
})

test('Markdown and HTML documents are Markdown sections by their headings, their tables as Markdown tables', async () => {
  assert.deepEqual(await read(new File(['# Ohm\n\nVoltage is $V = IR$.\n\n| Quantity | Unit |\n| --- | --- |\n| Voltage | V |\n'], 'ohm.md')),
    [{ locator: 'Ohm', text: 'Voltage is $V = IR$.\n\n| Quantity | Unit |\n| --- | --- |\n| Voltage | V |', format: 'markdown' }])
  assert.deepEqual(await read(new File(['<h1>Ohm</h1><p>Voltage</p><table><tr><th>Quantity</th><th>Unit</th></tr><tr><td>Voltage</td><td>V</td></tr></table>'], 'ohm.html')),
    [{ locator: 'Ohm', text: 'Voltage\n\n| Quantity | Unit |\n| --- | --- |\n| Voltage | V |', format: 'markdown' }])
})

test('plain text is split at paragraph ends into sections of about the target size, named by their lines', async () => {
  const paragraph = index => `Paragraph ${index}: ${'word '.repeat(170).trim()}\nwith a second line.`
  const paragraphs = Array.from({ length: 12 }, (_, index) => paragraph(index + 1))
  const sections = await read(new File([paragraphs.join('\n\n')], 'notes.txt'))
  assert.ok(sections.length > 1)
  for (const section of sections) assert.ok(section.text.length <= materialSectionLimits.splitChars && section.format === 'plain')
  assert.equal(sections.map(section => section.text).join('\n\n'), paragraphs.join('\n\n'))
  // Each paragraph takes 2 lines and a blank one, so sections name the lines they hold, one after another.
  const ranges = sections.map(section => section.locator.match(/^Lines (\d+)–(\d+)$/).slice(1).map(Number))
  assert.equal(ranges[0][0], 1)
  assert.equal(ranges.at(-1)[1], paragraphs.length * 3 - 1)
  ranges.slice(1).forEach(([from], index) => assert.equal(from, ranges[index][1] + 2))
})

test('a CSV file is split into row ranges, each section a Markdown table under the header row', async () => {
  const rows = Array.from({ length: 150 }, (_, index) => `term ${index + 1},"Definition ${index + 1}, which is long enough to fill a section with rows"`)
  const csv = ['Term,Definition', '"pipe | term","two\nlines"', ...rows].join('\n')
  const sections = await read(new File([csv], 'glossary.csv'))
  assert.ok(sections.length > 1)
  for (const section of sections) {
    assert.ok(section.text.startsWith('| Term | Definition |\n| --- | --- |\n'))
    assert.equal(section.format, 'markdown')
    assert.match(section.locator, /^Rows \d+–\d+$/)
  }
  assert.equal(sections[0].locator.split(/[ –]/)[1], '2')
  assert.ok(sections[0].text.includes('| pipe \\| term | two lines |'))
  assert.equal(sections.reduce((sum, section) => sum + section.text.split('\n').length - 2, 0), rows.length + 1)
  // Values stay as written: “007” is not read as a number.
  assert.match((await read(new File(['Code,Name\n007,Bond'], 'codes.csv')))[0].text, /\| 007 \| Bond \|/)
})

test('a workbook is read sheet by sheet, each sheet in row ranges under its header row, named by sheet and rows', async () => {
  const workbook = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([['Element', 'Symbol'], ['Hydrogen', 'H'], [], ['Helium', 'He']]), 'Elements')
  XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([['Year', 'Event'], ...Array.from({ length: 120 }, (_, index) => [1900 + index, `An event of some length in year ${1900 + index}`])]), 'Timeline')
  const sections = await read(new File([XLSX.write(workbook, { type: 'array', bookType: 'xlsx' })], 'science.xlsx'))
  // An empty row is skipped, but rows keep the numbers the sheet gives them.
  assert.deepEqual(sections[0], { locator: 'Elements › Rows 2–4', text: '| Element | Symbol |\n| --- | --- |\n| Hydrogen | H |\n| Helium | He |', format: 'markdown' })
  const timeline = sections.slice(1)
  assert.ok(timeline.length > 1)
  for (const section of timeline) {
    assert.match(section.locator, /^Timeline › Rows \d+–\d+$/)
    assert.ok(section.text.startsWith('| Year | Event |\n| --- | --- |\n'))
  }
  assert.equal(timeline.at(-1).locator.split('–')[1], '121')
})

test('JSON and XML are split into sections of whole records; a file that does not parse is read as text', async () => {
  const items = Array.from({ length: 80 }, (_, index) => ({ id: index + 1, term: `Term ${index + 1}`, definition: 'A definition that is long enough to matter.' }))
  const sections = await read(new File([JSON.stringify(items)], 'terms.json'))
  assert.ok(sections.length > 1)
  assert.equal(sections[0].locator, `Records 1–${sections[0].text.split('\n\n').length}`)
  assert.deepEqual(sections.flatMap(section => section.text.split('\n\n').map(text => JSON.parse(text))), items)
  assert.deepEqual(await read(new File(['{"a": 1, "b": [2]}'], 'object.json')), [{ locator: 'Records 1–2', text: '"a": 1\n\n"b": [\n  2\n]', format: 'plain' }])
  assert.deepEqual(await read(new File(['{ not json'], 'broken.json')), [{ locator: 'Lines 1–1', text: '{ not json', format: 'plain' }])

  const xml = `<glossary>${items.map(item => `<entry id="${item.id}"><term>${item.term}</term><definition>${item.definition}</definition></entry>`).join('')}</glossary>`
  const records = await read(new File([xml], 'glossary.xml'))
  assert.ok(records.length > 1)
  assert.equal(records.flatMap(section => section.text.split('\n\n')).length, items.length)
  assert.equal(records[0].text.split('\n\n')[0], '<entry id="1"><term>Term 1</term><definition>A definition that is long enough to matter.</definition></entry>')
})

/** A PDF of `contents`, one page's content stream each, in Helvetica. */
function pdf(contents) {
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>', `<< /Type /Pages /Kids [${contents.map((_, index) => `${4 + index * 2} 0 R`).join(' ')}] /Count ${contents.length} >>`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>']
  contents.forEach((content, index) => {
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${5 + index * 2} 0 R >>`)
    objects.push(`<< /Length ${content.length} >>\nstream\n${content}\nendstream`)
  })
  let out = '%PDF-1.4\n'
  const offsets = objects.map((object, index) => {
    const at = out.length
    out += `${index + 1} 0 obj\n${object}\nendobj\n`
    return at
  })
  const xref = out.length
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map(offset => `${String(offset).padStart(10, '0')} 00000 n \n`).join('')}`
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`
  return new File([out], 'scan.pdf', { type: 'application/pdf' })
}
const typed = 'BT /F1 12 Tf 72 720 Td (First line of a paragraph) Tj 0 -14 Td (and its second line.) Tj 0 -40 Td (A new paragraph.) Tj ET'
const scanned = '0 0 0 rg 100 100 200 200 re f'
const typedPage = { locator: 'Page 1', text: 'First line of a paragraph\nand its second line.\n\nA new paragraph.', format: 'plain', page: 1 }

test('a PDF page keeps its line ends and paragraphs, and a scanned page is offered for recognition, left out when declined', async () => {
  let offered
  assert.deepEqual(await read(pdf([typed, scanned]), { ...declined, offerRecognition: async pages => { offered = pages; return false } }), [typedPage])
  assert.equal(offered, 1)
  // A PDF with text on every page offers nothing.
  assert.deepEqual(await read(pdf([typed]), { ...declined, offerRecognition: async () => assert.fail('nothing to recognize') }), [typedPage])
})

test('accepted recognition starts once, reads each scanned page drawn at 300 dpi, and stops', async () => {
  const { createCanvas } = createRequire(require.resolve('pdfjs-dist'))('@napi-rs/canvas')
  globalThis.document = { createElement: () => createCanvas(1, 1) }
  const events = []
  const reading = {
    labels, offerRecognition: async pages => (events.push(`offer ${pages}`), true),
    recognizer: async () => (events.push('start'), {
      recognize: async canvas => (events.push(`page ${canvas.width}×${canvas.height}`), 'Scanned   words\n\n\n\nmore words'),
      terminate: async () => { events.push('stop') },
    }),
  }
  try {
    assert.deepEqual(await read(pdf([scanned, typed, scanned]), reading), [
      { locator: 'Page 1', text: 'Scanned words\n\nmore words', format: 'plain', page: 1 },
      { ...typedPage, locator: 'Page 2', page: 2 },
      { locator: 'Page 3', text: 'Scanned words\n\nmore words', format: 'plain', page: 3 },
    ])
  } finally {
    delete globalThis.document
  }
  assert.deepEqual(events, ['offer 2', 'start', 'page 2550×3300', 'page 2550×3300', 'stop'])
})

test('text recognition loads from the site itself: its worker, cores and the content language’s trained data', async () => {
  globalThis.window = { location: { href: 'https://learn.example/#/learning/1' } }
  try {
    const recognizer = await textRecognizer('ja')
    assert.equal(await recognizer.recognize({}), 'Recognized text')
    await recognizer.terminate()
  } finally {
    delete globalThis.window
  }
  const [worker] = tesseract.created
  assert.deepEqual({ ...worker, terminated: undefined }, {
    langs: 'jpn', oem: 1, terminated: undefined,
    options: { workerPath: 'https://learn.example/ocr/worker.min.js', corePath: 'https://learn.example/ocr/', langPath: 'https://learn.example/ocr/', workerBlobURL: false, cacheMethod: 'none' },
  })
  assert.ok(worker.terminated)
  // Every content language has trained data, and every file the build copies is in its package.
  assert.deepEqual(Object.keys(ocrLanguages).sort(), supportedLocales.map(locale => locale.code).sort())
  const { ocrFiles: files } = await server.ssrLoadModule('/vite.config.ts')
  assert.equal(files.filter(file => file.endsWith('.traineddata.gz')).length, supportedLocales.length)
  const { existsSync } = await import('node:fs')
  for (const file of files) assert.ok(existsSync(file), file)
})
