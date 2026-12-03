import ortWasmUrl from 'onnxruntime-web/ort-wasm-simd-threaded.wasm?url'
import ortMjsUrl from 'onnxruntime-web/ort-wasm-simd-threaded.mjs?url'
import type { PaddleOcrService } from 'ppu-paddle-ocr/web'

let servicePromise: Promise<PaddleOcrService> | undefined

async function createService() {
  const [ppu, ort] = await Promise.all([
    import('ppu-paddle-ocr/web'),
    import('onnxruntime-web'),
  ])
  ort.env.wasm.numThreads = 1
  ort.env.wasm.wasmPaths = { wasm: new URL(ortWasmUrl, location.href).href, mjs: new URL(ortMjsUrl, location.href).href }

  const service = new ppu.PaddleOcrService({
    model: { detection: '/ocr/detection.onnx', recognition: '/ocr/recognition.onnx', charactersDictionary: '/ocr/dict.txt' },
    session: { executionProviders: ['wasm'] },
    processing: { engine: 'canvas-native' },
  })
  await service.initialize()
  return service
}

function getService() {
  return servicePromise ??= createService().catch(error => {
    servicePromise = undefined
    throw error
  })
}

export function preloadOcr(): Promise<void> {
  return getService().then(() => undefined)
}

export async function recognizeImage(canvas: HTMLCanvasElement): Promise<string> {
  const service = await getService()
  // noCache: 库的全局缓存只用图像前 1024 字节做 key，
  // 同一应用/相同尺寸的画面会撞键返回陈旧结果
  const result = await service.recognize(canvas, { noCache: true, flatten: true })
  return result.text.trim()
}
