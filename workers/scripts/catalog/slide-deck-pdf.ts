/**
 * Writes a plain 16:9 slide deck as a PDF: one page per slide with its title and lines of text in Helvetica. The local
 * preview seeds it as a study material's original document, so the same bytes come out every time.
 */
export interface Slide {
  title: string
  lines: string[]
}

const page = { width: 960, height: 540, margin: 64 } as const
const encoder = new TextEncoder()

/** Text the standard Helvetica font can show: symbols outside its encoding are spelled out. */
function printable(text: string) {
  const spelled = text.replaceAll('Ω', ' ohm').replaceAll('×', 'x').replaceAll('÷', '/').replaceAll('²', '^2')
    .replaceAll('—', '-').replaceAll('–', '-').replaceAll('→', '->').replaceAll('’', "'").replaceAll('✓', 'OK')
  return spelled.replace(/[^\x20-\x7e]/g, '').replace(/[\\()]/g, char => `\\${char}`)
}

/** The page's drawing: the title, a rule under it, and the lines below. */
function content({ title, lines }: Slide) {
  const top = page.height - page.margin
  const body = lines.map((line, index) => `BT /F1 24 Tf ${page.margin} ${top - 110 - index * 40} Td (${printable(line)}) Tj ET`)
  return [
    `BT /F1 40 Tf ${page.margin} ${top - 30} Td (${printable(title)}) Tj ET`,
    `0.25 0.32 0.71 RG 3 w ${page.margin} ${top - 56} m ${page.width - page.margin} ${top - 56} l S`,
    ...body,
  ].join('\n')
}

export function slideDeckPdf(slides: Slide[]): Uint8Array {
  const objects: string[] = []
  const add = (body: string) => objects.push(body) // object number = index + 1
  const pageIds = slides.map((_, index) => 4 + index * 2)
  add('<< /Type /Catalog /Pages 2 0 R >>')
  add(`<< /Type /Pages /Kids [${pageIds.map(id => `${id} 0 R`).join(' ')}] /Count ${slides.length} >>`)
  add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>')
  for (const [index, slide] of slides.entries()) {
    const stream = content(slide)
    add(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${page.width} ${page.height}] /Resources << /Font << /F1 3 0 R >> >> /Contents ${pageIds[index]! + 1} 0 R >>`)
    add(`<< /Length ${encoder.encode(stream).length} >>\nstream\n${stream}\nendstream`)
  }
  let pdf = '%PDF-1.4\n'
  const offsets: number[] = []
  objects.forEach((body, index) => {
    offsets.push(encoder.encode(pdf).length)
    pdf += `${index + 1} 0 obj\n${body}\nendobj\n`
  })
  const xref = encoder.encode(pdf).length
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map(offset => `${String(offset).padStart(10, '0')} 00000 n \n`).join('')}`
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`
  return encoder.encode(pdf)
}
