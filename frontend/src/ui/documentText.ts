import { documentReadBytes, materialDocumentLimits } from '@testready/shared'

export async function importSections(file: File, signal: AbortSignal, pageLabel: (page: number) => string, keepPdf = false) {
  const pdf = /\.pdf$/i.test(file.name)
  const limit = keepPdf && pdf ? materialDocumentLimits.bytes : documentReadBytes
  if (file.size > limit) return { error: keepPdf && pdf ? 'materialDocumentFileLarge' : 'workspaceFileLarge' } as const

  if (pdf) {
    const { extractPdfPages } = await import('./pdfText')
    const { pages, pageCount } = await extractPdfPages(file, signal)
    return { sections: pages.map(({ number, text }) => ({ page: number, locator: pageLabel(number), text: text.trim() })).filter(item => item.text), pageCount }
  }
  const text = (await parseBrowserFile(file)).trim()
  return { sections: text ? [{ locator: '', text }] : [], pageCount: null }
}

const plainText = (file: File) => file.text()
const htmlFile = async (file: File) => htmlText(await file.text())
const pdfFile = async (file: File) => (await import('./pdfText')).extractPdfText(file)
const docxFile = async (file: File) => parseDocx(await file.arrayBuffer())
const spreadsheetFile = async (file: File) => parseExcel(await file.arrayBuffer())

/** How the browser reads each document type it accepts, by extension. */
const documentReaders: Record<string, (file: File) => Promise<string>> = {
  txt: plainText, md: plainText, json: plainText, xml: plainText, log: plainText, csv: plainText,
  html: htmlFile, htm: htmlFile,
  pdf: pdfFile,
  docx: docxFile,
  xlsx: spreadsheetFile, xls: spreadsheetFile, xlsm: spreadsheetFile, ods: spreadsheetFile,
  pptx: async file => parsePptx(await file.arrayBuffer()),
  odt: async file => parseOdt(await file.arrayBuffer()),
  epub: async file => parseEpub(await file.arrayBuffer()),
}

/** The `accept` value for a file input that takes any document `parseBrowserFile` reads. */
export const documentAccept = Object.keys(documentReaders).map(extension => `.${extension}`).join(',')

/** The text of a document the browser can read, by its extension; an unsupported file is an error. */
export async function parseBrowserFile(file: File): Promise<string> {
  const extension = file.name.includes('.') ? file.name.split('.').pop()!.toLowerCase() : ''
  const read = Object.hasOwn(documentReaders, extension) ? documentReaders[extension] : undefined
  if (!read) throw new Error(`Unsupported document type: ${extension}`)
  return read(file)
}

async function parseDocx(arrayBuffer: ArrayBuffer): Promise<string> {
  const mammoth = await import('mammoth')
  const result = await mammoth.extractRawText({ arrayBuffer })
  return result.value.trim()
}

async function parseExcel(arrayBuffer: ArrayBuffer): Promise<string> {
  const XLSX = await import('xlsx')
  const workbook = XLSX.read(new Uint8Array(arrayBuffer), { type: 'array' })
  const texts: string[] = []

  for (const sheetName of workbook.SheetNames) {
    const sheet = workbook.Sheets[sheetName]
    const csvText = XLSX.utils.sheet_to_csv(sheet!, { FS: '\t' })
    if (csvText.trim()) {
      texts.push(`[${sheetName}]\n${csvText}`)
    }
  }

  return texts.join('\n\n')
}

async function parsePptx(arrayBuffer: ArrayBuffer): Promise<string> {
  const slide = /^ppt\/slides\/slide(\d+)\.xml$/
  const zip = await unzipEntries(arrayBuffer, name => slide.test(name))
  const slides = Object.keys(zip).sort((a, b) => Number(slide.exec(a)![1]) - Number(slide.exec(b)![1]))
  return slides
    .map((name, index) => ({ index, text: elementText(xmlDocument(zip[name]!), ['a:t']).join('\n') }))
    .filter(({ text }) => text.trim())
    .map(({ index, text }) => `[Slide ${index + 1}]\n${text}`)
    .join('\n\n')
}

async function parseOdt(arrayBuffer: ArrayBuffer): Promise<string> {
  const content = (await unzipEntries(arrayBuffer, name => name === 'content.xml'))['content.xml']
  return content ? elementText(xmlDocument(content), ['text:h', 'text:p']).join('\n') : ''
}

async function parseEpub(arrayBuffer: ArrayBuffer): Promise<string> {
  const zip = await unzipEntries(arrayBuffer, name => /\.(x?html?)$/i.test(name) && !/(^|\/)(nav|toc)[^/]*$/i.test(name))
  const files = Object.keys(zip).sort()
  return files
    .map(name => htmlText(decode(zip[name]!)))
    .map(text => text.trim())
    .filter(Boolean)
    .join('\n\n')
}

/** Extracts only the archive entries a format needs. */
async function unzipEntries(data: ArrayBuffer, wanted: (name: string) => boolean) {
  const { unzipSync } = await import('fflate')
  return unzipSync(new Uint8Array(data), { filter: file => wanted(file.name) })
}

/** The readable text of an HTML document, without its scripts and styles. */
function htmlText(html: string) {
  const { body } = new DOMParser().parseFromString(html, 'text/html')
  body.querySelectorAll('script, style').forEach(element => element.remove())
  return (body.textContent ?? '').replace(/\n\s*\n\s*\n+/g, '\n\n').trim()
}

const decode = (bytes: Uint8Array) => new TextDecoder('utf-8').decode(bytes)
const xmlDocument = (bytes: Uint8Array) => new DOMParser().parseFromString(decode(bytes), 'application/xml')

/** Text of every element with one of the given qualified names, in document order. */
function elementText(document: Document, names: string[]) {
  const wanted = new Set(names)
  const texts: string[] = []
  const walker = document.createTreeWalker(document, NodeFilter.SHOW_ELEMENT)
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const element = node as Element
    if (wanted.has(element.tagName)) {
      const text = element.textContent?.trim()
      if (text) texts.push(text)
    }
  }
  return texts
}
