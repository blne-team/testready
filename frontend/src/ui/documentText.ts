import { unzipSync } from 'fflate'
import { learningLimits, materialDocumentLimits, studyMaterialLimits } from '@testready/shared'

export async function importSections(file: File, signal: AbortSignal, pageLabel: (page: number) => string, keepPdf = false) {
  const pdf = /\.pdf$/i.test(file.name)
  const limit = keepPdf ? (pdf ? materialDocumentLimits.bytes : studyMaterialLimits.importBytes) : learningLimits.uploadBytes
  if (file.size > limit) return { error: keepPdf && pdf ? 'materialDocumentFileLarge' : 'workspaceFileLarge' } as const

  if (pdf) {
    const { extractPdfPages } = await import('./pdfText')
    const { pages, pageCount } = await extractPdfPages(file, signal)
    return { sections: pages.map(({ number, text }) => ({ page: number, locator: pageLabel(number), text: text.trim() })).filter(item => item.text), pageCount }
  }
  const text = (await parseBrowserFile(file)).trim()
  return { sections: text ? [{ locator: '', text }] : [], pageCount: null }
}

export async function parseBrowserFile(file: File): Promise<string> {
  const ext = file.name.split('.').pop()?.toLowerCase() || 'txt'

  switch (ext) {
    case 'txt':
    case 'md':
    case 'json':
    case 'xml':
    case 'log':
    case 'csv':
      return file.text()

    case 'html':
    case 'htm':
      return parseHtml(await file.text())

    case 'pdf':
      return (await import('./pdfText')).extractPdfText(file)

    case 'docx':
      return parseDocx(await file.arrayBuffer())

    case 'xlsx':
    case 'xls':
    case 'xlsm':
    case 'ods':
      return parseExcel(await file.arrayBuffer())

    case 'pptx':
      return parsePptx(await file.arrayBuffer())

    case 'odt':
      return parseOdt(await file.arrayBuffer())

    case 'epub':
      return parseEpub(await file.arrayBuffer())

    default:
      return file.text()
  }
}

async function parseHtml(raw: string): Promise<string> {
  return raw
    .replace(/<style[^>]*>[\s\S]*?<\/style>/gi, '')
    .replace(/<script[^>]*>[\s\S]*?<\/script>/gi, '')
    .replace(/<[^>]+>/g, '\n')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\n{3,}/g, '\n\n')
    .trim()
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

  return texts.join('\n\n') || new TextDecoder('utf-8').decode(arrayBuffer)
}

async function parsePptx(arrayBuffer: ArrayBuffer): Promise<string> {
  const slide = /^ppt\/slides\/slide(\d+)\.xml$/
  const zip = unzipEntries(arrayBuffer, name => slide.test(name))
  const slides = Object.keys(zip).sort((a, b) => Number(slide.exec(a)![1]) - Number(slide.exec(b)![1]))
  if (!slides.length) return '[PPTX: no slides found]'
  return slides
    .map((name, index) => ({ index, text: elementText(xmlDocument(zip[name]!), ['a:t']).join('\n') }))
    .filter(({ text }) => text.trim())
    .map(({ index, text }) => `[Slide ${index + 1}]\n${text}`)
    .join('\n\n')
}

async function parseOdt(arrayBuffer: ArrayBuffer): Promise<string> {
  const content = unzipEntries(arrayBuffer, name => name === 'content.xml')['content.xml']
  if (!content) return '[ODT: no content.xml found]'
  return elementText(xmlDocument(content), ['text:h', 'text:p']).join('\n')
}

async function parseEpub(arrayBuffer: ArrayBuffer): Promise<string> {
  const zip = unzipEntries(arrayBuffer, name => /\.(x?html?)$/i.test(name) && !/(^|\/)(nav|toc)[^/]*$/i.test(name))
  const files = Object.keys(zip).sort()
  if (!files.length) return '[EPUB: no content files found]'
  return files
    .map(name => new DOMParser().parseFromString(decode(zip[name]!), 'text/html').body.innerText ?? '')
    .map(text => text.trim())
    .filter(Boolean)
    .join('\n\n')
}

/** Extracts only the archive entries a format needs. */
function unzipEntries(data: ArrayBuffer, wanted: (name: string) => boolean) {
  return unzipSync(new Uint8Array(data), { filter: file => wanted(file.name) })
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
