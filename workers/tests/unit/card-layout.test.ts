import { boardObject, boardObjectLimits } from '@testready/shared'
import { describe, expect, it } from 'vitest'
import { cardLayout } from '../../src/learning/card-layout'

describe('a board laid out in cards', () => {
  it('puts words longer than one note on the cards after it, every card a valid board item', () => {
    const long = 'The ratio of turns sets the ratio of voltages. '.repeat(Math.ceil(2.2 * boardObjectLimits.textChars / 47))
    const layout = cardLayout('Mistakes')
    const items = [layout.title, ...layout.add([{ text: long, color: 'ink' }, { text: 'My answer: B', color: 'yellow' }])]
    const notes = items.filter(item => item.kind === 'note')
    expect(notes).toHaveLength(4)
    for (const item of items) expect(boardObject('board').safeParse(item).success).toBe(true)
    expect(notes.slice(0, 3).map(note => note.text).join(' ')).toBe(long.trim())
    expect(notes[3]).toMatchObject({ text: 'My answer: B', color: 'yellow' })
  })
})
