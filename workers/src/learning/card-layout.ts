import { canvasLimits, canvasSizes, newId, type CanvasColor, type CanvasItem } from '@testready/shared'

export interface BoardCard {
  text: string
  color: CanvasColor
  kind?: 'note' | 'rectangle'
}

const { columns } = canvasSizes
const gap = canvasLimits.layoutGap

/**
 * A board laid out for the learner: a heading, then rows of cards. Each row starts a new group when `rows` is used, so
 * cards that belong together (such as the cards of one missed question) read left to right.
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
