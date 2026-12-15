import { boardLimits, boardObjectLimits, boardSizes, boardTextParts, newId, type BoardColor, type BoardItem } from '@testready/shared'

/** A card of a board laid out for the learner: a note in Markdown. */
export interface BoardCard {
  text: string
  color: BoardColor
}

const { columns } = boardSizes
const gap = boardLimits.layoutGap

/**
 * A board laid out for the learner: a heading, then rows of note cards. Each row starts a new group when `rows` is used,
 * so cards that belong together (such as the cards of one missed question) read left to right. A card's words longer than
 * one note holds go on in the cards after it (`boardTextParts`).
 */
export function cardLayout(heading: string) {
  const { card, heading: headingSize } = boardSizes
  const title: BoardItem = { id: newId(), kind: 'text', box: { x: 0, y: 0, ...headingSize }, text: `## ${heading}`, color: 'ink' }
  let y = headingSize.height + gap
  function add(cards: BoardCard[]): BoardItem[] {
    const row = cards.flatMap(card => card.text.length > boardObjectLimits.textChars ? boardTextParts(card.text).map(text => ({ ...card, text })) : [card])
    const items = row.map((entry, index): BoardItem => {
      const column = index % columns
      if (index && !column) y += card.height + gap
      return { id: newId(), kind: 'note', box: { x: column * (card.width + gap), y, ...card }, text: entry.text, color: entry.color }
    })
    if (row.length) y += card.height + gap * 2
    return items
  }
  return { title, add }
}
