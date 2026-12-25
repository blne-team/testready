import type { Locale } from '@testready/shared'
import { ocrFolder, ocrLanguages, ocrPaths } from './ocrFiles'

/**
 * Text recognition (OCR) of scanned pages on the device, with Tesseract (tesseract.js): offered when a PDF page has no
 * text of its own, and loaded only when the person accepts. Its worker, core and the content language's trained data come
 * from the site itself (`ocrFiles.ts`), so the site's Content-Security-Policy holds.
 */

/** Reads the text of page images, one at a time, until it is terminated. */
export interface TextRecognizer {
  recognize: (image: HTMLCanvasElement) => Promise<string>
  terminate: () => Promise<void>
}

/** A recognizer of text in `locale`, its worker started with the language's trained data from the site. */
export async function textRecognizer(locale: Locale): Promise<TextRecognizer> {
  const { createWorker, OEM } = await import('tesseract.js')
  const base = new URL(`${import.meta.env.BASE_URL}${ocrFolder}/`, window.location.href).href
  // The worker is the site's own script, not a blob, and keeps nothing in IndexedDB: the browser's cache holds the files.
  const worker = await createWorker(ocrLanguages[locale], OEM.LSTM_ONLY, { ...ocrPaths(base), workerBlobURL: false, cacheMethod: 'none' })
  return {
    recognize: async image => (await worker.recognize(image)).data.text,
    terminate: async () => { await worker.terminate() },
  }
}
