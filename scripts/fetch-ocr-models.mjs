import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ocrDir = resolve(dirname(fileURLToPath(import.meta.url)), '../frontend/public/ocr')

// The PP-OCRv6 tiny models that ppu-paddle-ocr's V6_TINY_MODEL names, pinned to one commit of the model repository and
// checked against these SHA-256 digests. Update the commit and the digests together when ppu-paddle-ocr moves on.
const commit = '7caff7b9d2325fc46925a214df9aec6354499587'
const media = `https://media.githubusercontent.com/media/PT-Perkasa-Pilar-Utama/ppu-paddle-ocr-models/${commit}`
const raw = `https://raw.githubusercontent.com/PT-Perkasa-Pilar-Utama/ppu-paddle-ocr-models/${commit}`
const targets = [
  { file: 'detection.onnx', url: `${media}/detection/ort/PP-OCRv6_tiny_det.ort`, sha256: '2816e82d26a09d6af722492f80f3059d458377c084eca88f34d84ddf9b385580' },
  { file: 'recognition.onnx', url: `${media}/recognition/ort/PP-OCRv6_tiny_rec.ort`, sha256: 'efc46adf1bde1e05b58748268abb0e71791bfa8616c435676bbca13d1ea47767' },
  { file: 'dict.txt', url: `${raw}/recognition/ppocrv6_tiny_dict.txt`, sha256: '2f3717bbd530b681b6db3be35cc485e8a41a932b9558b833986bf0894eb21f2d' },
]

const digest = bytes => createHash('sha256').update(bytes).digest('hex')

async function download(url) {
  for (let attempt = 1; ; attempt++) {
    const response = await fetch(url)
    if (response.ok) return Buffer.from(await response.arrayBuffer())
    if (attempt === 2) throw new Error(`download failed ${response.status}: ${url}`)
    console.warn(`[ocr] attempt ${attempt} failed with ${response.status}, retrying`)
  }
}

mkdirSync(ocrDir, { recursive: true })
for (const { file, url, sha256 } of targets) {
  const dest = join(ocrDir, file)
  if (existsSync(dest) && digest(readFileSync(dest)) === sha256) {
    console.log(`[ocr] ${file} is up to date`)
    continue
  }
  console.log(`[ocr] downloading ${file}`)
  const bytes = await download(url)
  const actual = digest(bytes)
  if (actual !== sha256) throw new Error(`[ocr] ${file} has SHA-256 ${actual}, expected ${sha256}: ${url}`)
  writeFileSync(dest, bytes)
  console.log(`[ocr] downloaded ${file} (${bytes.byteLength} bytes)`)
}

console.log('OCR assets ready.')
