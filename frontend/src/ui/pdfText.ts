import * as pdfjsLib from 'pdfjs-dist'
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl

// macOS Quartz 生成的 PDF 常把汉字映射到 Kangxi 部首/CJK 兼容字符码点
//（如 ⼈⼤⽹），视觉相同但码点不同，会严重影响搜题匹配，按 NFKC 归一化回标准汉字
function normalizeCompatChars(s: string): string {
  return s.replace(/[\u2E80-\u2EFF\u2F00-\u2FDF\uF900-\uFAFF]/g, (ch) => ch.normalize('NFKC'))
}

// page.getTextContent() 内部对 ReadableStream 做 for-await 迭代，
// 旧版 WKWebView 不支持 ReadableStream 异步迭代器（TypeError），
// 这里改用 streamTextContent() + getReader() 手动消费，兼容性更好。
export async function getPageText(page: pdfjsLib.PDFPageProxy): Promise<string> {
  const stream = page.streamTextContent()
  const reader = stream.getReader()
  const items: any[] = []
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      if (value?.items?.length) items.push(...value.items)
    }
  } finally {
    reader.releaseLock()
  }
  return normalizeCompatChars(
    items
      .map((item: any) => item.str)
      .join(' ')
      .replace(/\s+/g, ' ')
      .trim()
  )
}

export async function extractPdfPages(file: File, signal?: AbortSignal) {
  const arrayBuffer = await file.arrayBuffer()
  const loadingTask = pdfjsLib.getDocument({ data: arrayBuffer })
  const pdf = await loadingTask.promise

  const pages: { number: number; text: string }[] = []

  try {
    for (let i = 1; i <= pdf.numPages; i++) {
      signal?.throwIfAborted()
      const page = await pdf.getPage(i)
      const pageText = await getPageText(page)
      if (pageText) pages.push({ number: i, text: pageText })
    }
    return pages
  } finally {
    await loadingTask.destroy()
  }
}

export async function extractPdfText(file: File): Promise<string> {
  return (await extractPdfPages(file)).map(page => page.text).join('\n\n')
}
