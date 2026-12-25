import type { Item } from '@testready/shared'
import { describe, expect, it } from 'vitest'
import { givesAway } from '../../src/assistant/answers/waiting'

const choice = (prompt: string, right: string, ...wrong: string[]): Item => ({ prompt, interaction: { kind: 'choice', multiple: false, options: [right, ...wrong].map((text, index) => ({ id: `${index}`, text, correct: !index })) } })
const prime = choice('Which is a prime number?', '23', '21', '25')
const typed: Item = { prompt: 'The unit of resistance is the ___.', interaction: { kind: 'textEntry', blanks: [{ accepted: ['ohm', 'Ω'] }] } }

describe('a reply about a question that waits', () => {
  it.each([
    [prime, 'So **23** is the prime number.'], [prime, 'Only 2３ has no divisor.'], [typed, 'It is named after Ohm.'], [typed, 'We write $\\Omega$ or Ω.'],
    [choice('What current flows?', '3 A'), '12 ÷ 4 = 3'], [choice('What is it?', '3.5 V'), 'about ≈ 3.5'], [choice('哪种现象？', '蒸发'), '答案是「蒸发」。'],
  ])('gives %o away with %s', (item, reply) => expect(givesAway(reply, item)).toBe(true))
  it.each([
    [prime, 'Try to divide each by 2, 3 and 5.'], [prime, 'There are 230 ways to think about it.'], [typed, 'Think of who found the law.'], [choice('What current flows?', '3 A'), 'If it were 12 ÷ 2 = 6, more would flow. 3.2 is not whole.'],
    // The question says it itself.
    [choice('Is evaporation or condensation the change to vapour?', 'Evaporation', 'Condensation'), 'Evaporation and condensation are opposites.'],
  ])('leaves %o to them with %s', (item, reply) => expect(givesAway(reply, item)).toBe(false))
})
