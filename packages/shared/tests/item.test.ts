import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  item, itemLimits, itemResponse, itemText, itemView, optionLetters, responseFeedback, responseText, rightResponse, scoreResponse,
  solutionText, type Item,
} from '../src/questions/item.ts'

const choice = (multiple = false) => item.parse({
  prompt: 'Which are prime?',
  interaction: { kind: 'choice', multiple, options: [
    { text: '2', correct: true, feedback: 'Two has no divisors but 1 and itself.' }, { text: '4', feedback: 'Four is 2 × 2.' },
    { id: 'five', text: '5', correct: true },
  ] },
  hint: 'A prime has exactly two divisors.',
  explanation: '',
}) as Item
const blanks = item.parse({ prompt: 'The unit of ___ is the ___.', interaction: { kind: 'textEntry', blanks: [{ accepted: ['resistance'] }, { accepted: ['ohm', 'Ω'] }] } })
const written = item.parse({ prompt: 'Why must a circuit be closed?', interaction: { kind: 'extendedText', reference: 'Current needs a closed path.' } })

test('options without ids take their letter, and empty optional words are dropped', () => {
  const parsed = choice()
  assert.deepEqual(parsed.interaction.kind === 'choice' && parsed.interaction.options.map(option => option.id), ['a', 'b', 'five'])
  assert.equal('explanation' in parsed, false)
  assert.equal(optionLetters.length, itemLimits.options.max)
  assert.equal(optionLetters.join(''), 'ABCDEFGHIJKLMNOPQRSTUVWXYZ')
})

test('a choice needs a correct option and distinct option ids', () => {
  const issues = (options: object[]) => item.safeParse({ prompt: 'Pick', interaction: { kind: 'choice', options } }).error?.issues.map(issue => issue.message)
  assert.deepEqual(issues([{ text: 'A' }, { text: 'B' }]), ['A choice needs a correct option'])
  assert.deepEqual(issues([{ id: 'b', text: 'A', correct: true }, { text: 'B' }]), ['Each option needs its own id'])
  assert.equal(item.safeParse({ prompt: 'Pick', interaction: { kind: 'choice', options: [{ text: 'A', correct: true }] } }).success, false)
})

test('choose one accepts any correct option; choose several exactly the correct ones', () => {
  assert.equal(scoreResponse(choice(), { kind: 'choice', selected: ['five'] }), true)
  assert.equal(scoreResponse(choice(), { kind: 'choice', selected: ['b'] }), false)
  assert.equal(scoreResponse(choice(), { kind: 'choice', selected: ['a', 'five'] }), null)
  assert.equal(scoreResponse(choice(true), { kind: 'choice', selected: ['five', 'a'] }), true)
  assert.equal(scoreResponse(choice(true), { kind: 'choice', selected: ['a'] }), false)
  assert.equal(scoreResponse(choice(true), { kind: 'choice', selected: ['a', 'a'] }), null)
  assert.equal(scoreResponse(choice(true), { kind: 'choice', selected: ['z'] }), null)
  assert.equal(scoreResponse(choice(), { kind: 'textEntry', values: ['2'] }), null)
})

test('blanks match their accepted answers whatever the presentation, and a written answer goes to the tutor', () => {
  assert.equal(scoreResponse(blanks, { kind: 'textEntry', values: ['Resistance', 'ＯＨＭ。'] }), true)
  assert.equal(scoreResponse(blanks, { kind: 'textEntry', values: ['resistance', 'Ω'] }), true)
  assert.equal(scoreResponse(blanks, { kind: 'textEntry', values: ['resistance', 'volt'] }), false)
  assert.equal(scoreResponse(blanks, { kind: 'textEntry', values: ['resistance'] }), null)
  assert.equal(scoreResponse(written, { kind: 'extendedText', text: 'Because.' }), 'judge')
  const one = (accepted: string[]) => item.parse({ prompt: 'Fill ___', interaction: { kind: 'textEntry', blanks: [{ accepted }] } })
  assert.equal(scoreResponse(one(['an apple']), { kind: 'textEntry', values: ['  an  Apple '] }), true)
  assert.equal(scoreResponse(one(['km/h']), { kind: 'textEntry', values: ['km'] }), false)
  assert.equal(scoreResponse(one(['3.14']), { kind: 'textEntry', values: ['3.14。'] }), true)
})

test('punctuation after an answer is ignored, but for a mark that is part of the accepted one', () => {
  const right = (accepted: string, value: string) => scoreResponse(item.parse({ prompt: 'Fill ___', interaction: { kind: 'textEntry', blanks: [{ accepted: [accepted] }] } }), { kind: 'textEntry', values: [value] })
  for (const value of ['n!', 'N！', 'n!.', ' n! ']) assert.equal(right('n!', value), true, value)
  for (const value of ['n', 'n.', 'n?', '!']) assert.equal(right('n!', value), false, value)
  for (const mark of ['!', '?', ':', '.', '。']) {
    assert.equal(right(mark, mark), true, mark)
    assert.equal(right(mark, 'n'), false, mark)
  }
  for (const value of ['ohm', 'ohm.', 'ohm!', 'Ohm？', 'ohm。']) for (const accepted of ['ohm', 'ohm.']) assert.equal(right(accepted, value), true, `${accepted} ${value}`)
})

test('a learner sees no key, and responses keep to the limits', () => {
  assert.deepEqual(itemView(choice()), {
    prompt: 'Which are prime?', hint: 'A prime has exactly two divisors.',
    interaction: { kind: 'choice', multiple: false, options: [{ id: 'a', text: '2' }, { id: 'b', text: '4' }, { id: 'five', text: '5' }] },
  })
  assert.deepEqual(itemView(blanks).interaction, { kind: 'textEntry', blanks: 2 })
  assert.deepEqual(itemView(written).interaction, { kind: 'extendedText' })
  assert.equal(itemResponse.safeParse({ kind: 'textEntry', values: ['', ' '] }).success, false)
  assert.equal(itemResponse.safeParse({ kind: 'extendedText', text: 'x'.repeat(itemLimits.responseChars + 1) }).success, false)
})

test('feedback and text read the item as the learner saw it', () => {
  assert.deepEqual(responseFeedback(choice(true), { kind: 'choice', selected: ['b', 'a'] }), ['Two has no divisors but 1 and itself.', 'Four is 2 × 2.'])
  assert.equal(itemText(choice()), 'Which are prime?\n\n- A. 2\n- B. 4\n- C. 5')
  assert.equal(responseText(choice(), { kind: 'choice', selected: ['five'] }), '- C. 5')
  assert.equal(solutionText(choice()), '- A. 2\n- C. 5')
  assert.equal(responseText(blanks, { kind: 'textEntry', values: ['resistance', 'volt'] }), '1. resistance\n2. volt')
  assert.equal(solutionText(blanks), '1. resistance\n2. ohm / Ω')
  assert.equal(solutionText(written), 'Current needs a closed path.')
})

test('the response an author would give is right, whatever the interaction', () => {
  for (const scored of [choice(), choice(true), blanks]) assert.equal(scoreResponse(scored, itemResponse.parse(rightResponse(scored))), true)
  assert.deepEqual(rightResponse(written), { kind: 'extendedText', text: 'Current needs a closed path.' })
})
