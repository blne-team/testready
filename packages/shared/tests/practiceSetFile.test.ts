import { test } from 'node:test'
import assert from 'node:assert/strict'
import { hasFormat, practiceSetBatch, practiceSetFileSchema, practiceSetRequests } from '../src/draft-question.ts'
import { itemLimits, optionLetters } from '../src/item.ts'
import { practiceSetLimits } from '../src/limits.ts'

/** A request body's size in UTF-8 bytes, as the Worker's body limit counts it. */
const jsonBytes = (value: unknown) => new TextEncoder().encode(JSON.stringify(value)).length

/** The PNG signature and the start of its header chunk. */
const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUg=='

test('an imported practice set reads each question as an item, with its option ids by letter', () => {
  const parsed = practiceSetFileSchema.parse({
    title: ' Bank 1 ',
    questions: [
      { item: { prompt: 'Which one?', interaction: { kind: 'choice', options: [{ text: 'First' }, { text: 'Second', correct: true }] } }, image: { data: png } },
      { item: { prompt: 'Is it?', interaction: { kind: 'choice', options: [{ text: 'True', correct: true }, { text: 'False' }] }, explanation: ' Because. ' } },
    ],
  })
  assert.equal(parsed.title, 'Bank 1')
  // A set is one learners practise unless its file says it is for exams only.
  assert.equal(parsed.examOnly, false)
  assert.equal(practiceSetFileSchema.parse({ title: 'Pool', examOnly: true, questions: parsed.questions }).examOnly, true)
  assert.deepEqual(parsed.questions[0], {
    item: { prompt: 'Which one?', interaction: { kind: 'choice', multiple: false, options: [
      { id: 'a', text: 'First', correct: false }, { id: 'b', text: 'Second', correct: true },
    ] } },
    image: { data: png, description: '' },
  })
  assert.equal(parsed.questions[1]!.item.explanation, 'Because.')
  assert.equal(hasFormat('true_false', parsed.questions[1]!.item), true)
})

test('an import names the question and field of each problem', () => {
  const choice = (correct: boolean) => ({ kind: 'choice', options: [{ text: 'A', correct }, { text: 'B' }] })
  const result = practiceSetFileSchema.safeParse({
    title: 'Bank',
    questions: [
      { item: { prompt: 'Fine', interaction: choice(true) } },
      { item: { prompt: 'No correct option', interaction: choice(false) } },
      { item: { prompt: 'Not an image', interaction: choice(true) }, image: { data: 'data:text/html;base64,PGI+' } },
    ],
  })
  assert.equal(result.success, false)
  assert.deepEqual(result.error.issues.map(issue => issue.path.join('.')), ['questions.1.item.interaction.options', 'questions.2.image.data'])
})

test('a practice set holds any number of questions, saved in requests within the batch size', () => {
  const question = { item: { prompt: 'Blank', interaction: { kind: 'textEntry', blanks: [{ accepted: ['x'] }] } } }
  const parsed = practiceSetFileSchema.parse({ title: 'Bank', questions: Array(5000).fill(question) })
  assert.equal(parsed.questions.length, 5000)
  const draft = { collectionId: '019b1a2c-0000-7000-8000-000000000000', title: 'Bank', examOnly: false }
  const questions = parsed.questions.map(({ item }, position) => ({ id: `019b1a2c-0000-7000-8000-${String(position).padStart(12, '0')}`, item, position }))
  const requests = practiceSetRequests(draft, { questions, moved: [], removed: ['019b1a2c-0000-7000-9000-000000000000'] })
  assert.ok(requests.length > 1)
  for (const request of requests) {
    assert.ok(jsonBytes({ ...request, revision: Number.MAX_SAFE_INTEGER }) <= practiceSetLimits.batchBytes)
    assert.ok(request.questions.length <= practiceSetLimits.batchQuestions)
    assert.ok(practiceSetBatch.safeParse({ ...request, revision: 0 }).success)
  }
  assert.deepEqual(requests.flatMap(request => request.questions.map(({ position }) => position)), questions.map(({ position }) => position))
  assert.deepEqual(requests[0]!.removed, ['019b1a2c-0000-7000-9000-000000000000'])
  // A request of more questions than a batch takes is refused by name.
  const tooMany = practiceSetBatch.safeParse({ ...draft, revision: 0, questions: questions.slice(0, practiceSetLimits.batchQuestions + 1), moved: [], removed: [] })
  assert.deepEqual((tooMany.error?.issues[0] as { params?: unknown } | undefined)?.params, { limit: 'practice_set_batch_too_large' })
  // A change of the title or of who the set is for is one request.
  assert.deepEqual(practiceSetRequests(draft, { questions: [], moved: [], removed: [] }), [{ ...draft, questions: [], moved: [], removed: [] }])
})

test('a save from the whole editor form sends only the batch fields, which the strict batch accepts', () => {
  const form = {
    id: '019b1a2c-0000-7000-8000-00000000000a', collectionId: '019b1a2c-0000-7000-8000-000000000000', title: 'Bank', examOnly: true,
    revision: null, publishedRevision: null, questions: [],
  }
  const question = { id: '019b1a2c-0000-7000-8000-000000000001', position: 0,
    item: { prompt: 'Which one?', interaction: { kind: 'choice' as const, multiple: false, options: [{ id: 'a', text: 'First', correct: true }, { id: 'b', text: 'Second', correct: false }] } } }
  const [request, ...rest] = practiceSetRequests(form, { questions: [question], moved: [], removed: [] })
  assert.equal(rest.length, 0)
  assert.deepEqual(Object.keys(request!).sort(), ['collectionId', 'examOnly', 'moved', 'questions', 'removed', 'title'])
  assert.equal(request!.examOnly, true)
  assert.equal(practiceSetBatch.safeParse({ ...request, revision: null }).success, true)
})

test('the largest question fits one request, in the widest characters a text takes', () => {
  const wide = (chars: number) => '界'.repeat(chars)
  const largest = {
    id: '019b1a2c-0000-7000-8000-000000000000', position: 0,
    item: {
      prompt: wide(itemLimits.promptChars), hint: wide(itemLimits.hintChars), explanation: wide(itemLimits.explanationChars),
      interaction: { kind: 'choice' as const, multiple: false, options: optionLetters.map((letter, index) =>
        ({ id: letter.toLowerCase(), text: wide(itemLimits.optionChars), correct: index === 0, feedback: wide(itemLimits.feedbackChars) })) },
    },
  }
  const request = { collectionId: largest.id, title: wide(practiceSetLimits.title), examOnly: false, revision: Number.MAX_SAFE_INTEGER, questions: [largest], moved: [], removed: [] }
  assert.equal(practiceSetBatch.safeParse(request).success, true)
  assert.ok(jsonBytes(request) <= practiceSetLimits.batchBytes)
})

test('an import takes images of any format as padded base64, and rejects malformed base64 before uploading any', () => {
  const svg = `data:image/svg+xml;base64,${btoa('<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"/>')}`
  const question = (data: string) => ({ item: { prompt: 'Blank', interaction: { kind: 'textEntry', blanks: [{ accepted: ['x'] }] } }, image: { data } })
  for (const data of [png, svg, png.replace('image/png', 'image/heic')]) {
    assert.equal(practiceSetFileSchema.safeParse({ title: 'Bank', questions: [question(data)] }).success, true, data)
  }
  for (const data of ['A', 'AA=', 'A===', 'AAAA====', 'iVBORw0KGgoAAAANSUhEUg'].map(encoded => `data:image/png;base64,${encoded}`)) {
    assert.equal(practiceSetFileSchema.safeParse({ title: 'Bank', questions: [question(data)] }).success, false, data)
  }
})
