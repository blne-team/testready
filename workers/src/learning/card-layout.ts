import { canvasLimits, canvasSizes, lectureDraftLimits, newId, type CanvasColor, type CanvasItem } from '@testready/shared'

export interface BoardCard {
  text: string
  color: CanvasColor
  kind?: 'note' | 'rectangle'
}

const { columns, text: metrics } = canvasSizes
const gap = canvasLimits.layoutGap

/**
 * A board laid out for the learner: a heading, then rows of cards. Each row starts a new group when `rows` is used, so
 * cards that belong together (one missed question, one key point) read left to right.
 */
export function cardBoard(heading: string, rows: BoardCard[][]): CanvasItem[] {
  const { card, heading: headingSize } = canvasSizes
  const items: CanvasItem[] = [{ id: newId(), kind: 'text', x: 0, y: 0, ...headingSize, text: heading, color: 'ink' }]
  let y = headingSize.height + gap
  for (const row of rows) {
    row.forEach((entry, index) => {
      const column = index % columns
      if (index && !column) y += card.height + gap
      items.push({ id: newId(), kind: entry.kind ?? 'note', x: column * (card.width + gap), y, ...card, text: entry.text, color: entry.color })
    })
    if (row.length) y += card.height + gap * 2
  }
  return items
}

/** A diagram of labelled boxes joined by labelled arrows, laid out left to right in rows of `columns`. */
export interface StepDiagram {
  nodes: { id: string; label: string }[]
  edges: { from: string; to: string; label: string }[]
}

/**
 * One stage of a lecture, presented as a scene: its narration is read while its items appear in teaching order. The
 * explanation and its sources come first, then a slide of a deck the step teaches from, the diagram, the key points, the
 * worked example, a clip of the lecture recording, and last a quiz card for the learner to answer.
 */
export interface LectureStep {
  /** The step frame's id, kept when a lecture is redrafted so learners' notes and answers stay with their step. */
  id?: string
  title: string
  narration: string
  explanation: string
  keyPoints: string[]
  example: string
  /** Where the explanation comes from, shown under it. */
  sources: string[]
  diagram?: StepDiagram
  /** A slide of a material's document to show in a slides player. */
  slides?: { materialId: string; revision: number; page: number; caption: string }
  clip?: { media: string; startMs: number; caption: string }
  /** `itemId` keeps a quiz card's id when its question carries over, so learners' answers stay with it. */
  quiz?: { slug: string; version: number; id: string; stem: string; itemId?: string }
}

const keyPointColors: CanvasColor[] = ['blue', 'mint', 'violet']
const inner = canvasSizes.heading.width

/** The reading height of `text` in a box `width` wide, by the shared text metrics. */
function measured(text: string, width: number) {
  const perLine = Math.max(Math.floor(width / metrics.charWidth), 1)
  const lines = text.split('\n').reduce((sum, line) => sum + Math.max(Math.ceil(line.length / perLine), 1), 0)
  return Math.max(lines * metrics.lineHeight + metrics.padding, metrics.minHeight)
}

/**
 * The height of a box `width` wide for `text` of at most `chars` characters: as tall as the text reads, but no taller
 * than the longest text of that bound on unbroken lines, so line breaks never push a step past its frame. Text that
 * still does not fit is drawn smaller to fit its shape.
 */
const textHeight = (text: string, width: number, chars: number) => Math.min(measured(text, width), measured('x'.repeat(chars), width))

/** The sources line under a step's explanation reads as one more paragraph of at most this many characters. */
const sourcesChars = Math.floor(inner / metrics.charWidth)

/** The diagram's boxes in rows of `columns` across `width`, and an arrow, labelled at its middle, for each edge. */
function diagramItems(diagram: StepDiagram, left: number, top: number, width: number, cue: number) {
  const { diagramNode: node, arrowLabel } = canvasSizes
  const across = Math.min(diagram.nodes.length, columns)
  const spacing = (width - across * node.width) / Math.max(across - 1, 1)
  const boxes = new Map(diagram.nodes.map((entry, index) => [entry.id, {
    id: newId(), kind: 'rectangle' as const, x: left + (index % columns) * (node.width + spacing),
    y: top + Math.floor(index / columns) * (node.height + gap * 2), ...node, text: entry.label, color: 'blue' as const, cue,
  }]))
  const centre = (box: CanvasItem) => ({ x: box.x + box.width / 2, y: box.y + box.height / 2 })
  /** Where the line from `box`'s centre toward `target` leaves the box, so an arrow runs between edges, not over labels. */
  const edge = (box: CanvasItem, target: { x: number; y: number }) => {
    const middle = centre(box)
    const [dx, dy] = [target.x - middle.x, target.y - middle.y]
    const reach = Math.min(dx ? box.width / 2 / Math.abs(dx) : Infinity, dy ? box.height / 2 / Math.abs(dy) : Infinity)
    return { x: middle.x + dx * reach, y: middle.y + dy * reach }
  }
  const links = diagram.edges.flatMap(link => {
    const from = boxes.get(link.from)
    const to = boxes.get(link.to)
    if (!from || !to || from === to) return []
    const [start, end] = [edge(from, centre(to)), edge(to, centre(from))]
    const arrow: CanvasItem = { id: newId(), kind: 'arrow', x: start.x, y: start.y, width: Math.max(Math.abs(end.x - start.x), canvasLimits.minSize),
      height: Math.max(Math.abs(end.y - start.y), canvasLimits.minSize), points: [0, 0, end.x - start.x, end.y - start.y], text: '', color: 'ink', cue: cue + 1 }
    // The label sits above the arrow's middle, no wider than the gap it spans, so it never covers a box.
    const labelWidth = Math.max(Math.min(node.width, Math.hypot(end.x - start.x, end.y - start.y) - gap), metrics.minHeight)
    return link.label ? [arrow, { id: newId(), kind: 'text' as const, x: (start.x + end.x) / 2 - labelWidth / 2, y: (start.y + end.y) / 2 - arrowLabel.offset,
      width: labelWidth, height: arrowLabel.height, text: link.label, color: 'ink' as const, cue: cue + 1 }] : [arrow]
  })
  const rows = Math.ceil(diagram.nodes.length / columns)
  return { items: [...boxes.values(), ...links], height: rows * node.height + (rows - 1) * gap * 2 }
}

/**
 * A lecture canvas: its title and objectives, then each step as a titled frame, top to bottom, with its narration and its
 * items in the order they appear when the step is presented. Every item of a step lies inside its frame: text boxes are
 * bounded by the draft limits, which keep the largest step within `canvasLimits.dimension`.
 */
export function lectureCanvas(title: string, objectives: string, steps: LectureStep[]): CanvasItem[] {
  const { card, heading, quiz, lectureClip, keyPoint, step: frame } = canvasSizes
  const items: CanvasItem[] = [{ id: newId(), kind: 'text', x: 0, y: 0, width: inner + frame.padding * 2, height: heading.height, text: title, color: 'ink' }]
  let y = heading.height + gap
  if (objectives) {
    const height = Math.min(measured(objectives, inner), canvasLimits.dimension)
    items.push({ id: newId(), kind: 'note', x: frame.padding, y, width: inner, height, text: objectives, color: 'amber' })
    y += height + gap * 2
  }
  for (const stage of steps) {
    const top = y
    const content: CanvasItem[] = []
    let inside = top + frame.title
    let cue = 0
    const place = (item: Omit<CanvasItem, 'id' | 'x' | 'y' | 'cue'>, id = newId()) => {
      content.push({ id, x: frame.padding, y: inside, ...item, cue: Math.min(++cue, canvasLimits.cues) })
      inside += item.height + gap
    }
    const explanation = [stage.explanation, ...stage.sources.length ? [`— ${stage.sources.join('; ')}`] : []].join('\n\n').trim()
    if (explanation) {
      place({ kind: 'text', width: inner, height: textHeight(explanation, inner, lectureDraftLimits.explanationChars + sourcesChars), text: explanation, color: 'ink' })
    }
    if (stage.slides) {
      const { materialId, revision, page, caption } = stage.slides
      place({ kind: 'slides', ...canvasSizes.slides, text: caption, color: 'ink', document: { materialId, revision }, page })
    }
    if (stage.diagram?.nodes.length) {
      const diagram = diagramItems(stage.diagram, frame.padding, inside, inner, Math.min(++cue, canvasLimits.cues - 1))
      content.push(...diagram.items)
      cue++
      inside += diagram.height + gap
    }
    // Key points sit in rows of cards as tall as the longest point in the row needs.
    for (let first = 0; first < stage.keyPoints.length; first += columns) {
      const row = stage.keyPoints.slice(first, first + columns)
      const height = Math.max(...row.map(point => textHeight(point, card.width, lectureDraftLimits.keyPointChars)), keyPoint.minHeight)
      row.forEach((point, column) => content.push({ id: newId(), kind: 'note', x: frame.padding + column * (card.width + gap), y: inside,
        width: card.width, height, text: point, color: keyPointColors[(first + column) % keyPointColors.length]!, cue: Math.min(++cue, canvasLimits.cues) }))
      inside += height + gap
    }
    if (stage.example) place({ kind: 'rectangle', width: inner, height: textHeight(stage.example, inner, lectureDraftLimits.exampleChars), text: stage.example, color: 'amber' })
    if (stage.clip) place({ kind: 'clip', ...lectureClip, text: stage.clip.caption, color: 'ink', media: stage.clip.media, startMs: stage.clip.startMs })
    if (stage.quiz) {
      const { stem, itemId, ...question } = stage.quiz
      place({ kind: 'quiz', ...quiz, text: stem, color: 'violet', question }, itemId)
    }
    const height = inside - top + frame.padding - gap
    items.push({ id: stage.id ?? newId(), kind: 'step', x: 0, y: top, width: inner + frame.padding * 2, height, text: stage.title, color: 'ink',
      ...stage.narration && { narration: stage.narration } }, ...content)
    y = top + height + gap * 2
  }
  return items
}
