import { test } from 'node:test'
import assert from 'node:assert/strict'
import { draftAnswerIssues, isChoiceAnswer, practiceSetBytes, practiceSetFileSchema } from '../src/draft-question.ts'
import { draftQuestionChoices, optionLetters, practiceSetLimits } from '../src/saas.ts'

/** The PNG signature and the start of its header chunk. */
const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUg=='

test('an imported practice set is read in the canonical draft form', () => {
  const parsed = practiceSetFileSchema.parse({
    title: ' Bank 1 ',
    questions: [
      { type: 'single_choice', stem: 'Which one?', options: ['a.  First', 'b.  Second'], answer: 'b', image: { data: png } },
      { type: 'true_false', stem: 'Is it?', answer: 'TRUE', analysis: 'Because.' },
    ],
  })
  assert.equal(parsed.title, 'Bank 1')
  assert.deepEqual(parsed.questions[0], {
    type: 'single_choice', stem: 'Which one?', options: ['First', 'Second'], answer: 'B', analysis: '', image: { data: png, description: '' },
  })
  assert.deepEqual(parsed.questions[1], { type: 'true_false', stem: 'Is it?', options: [], answer: 'True', analysis: 'Because.' })
})

test('an import names the question and field of each problem', () => {
  const result = practiceSetFileSchema.safeParse({
    title: 'Bank',
    questions: [
      { type: 'single_choice', stem: 'Fine', options: ['A', 'B'], answer: 'A' },
      { type: 'single_choice', stem: 'Answer out of range', options: ['A', 'B'], answer: 'C' },
      { type: 'single_choice', stem: 'Not an image', options: ['A', 'B'], answer: 'A', image: { data: 'data:text/html;base64,PGI+' } },
    ],
  })
  assert.equal(result.success, false)
  assert.deepEqual(result.error.issues.map(issue => issue.path.slice(0, 2)), [['questions', 1], ['questions', 2]])
})

test('each answer problem is reported with what staff need to fix it', () => {
  assert.deepEqual(draftAnswerIssues('true_false', 'Maybe', []), [{ problem: 'true_false_answer' }])
  assert.deepEqual(draftAnswerIssues('single_choice', 'A, B', ['One', ' ']), [
    { problem: 'option_empty', index: 1 }, { problem: 'answer_single', answer: 'AB' },
  ])
  assert.deepEqual(draftAnswerIssues('multi_choice', 'ac', ['One', 'Two']), [{ problem: 'answer_range', answer: 'AC', optionCount: 2 }])
  assert.deepEqual(draftAnswerIssues('multi_choice', 'A1', ['One', 'Two']), [{ problem: 'answer_letters', answer: 'A1' }])
  assert.deepEqual(draftAnswerIssues('multi_choice', 'AA', ['One', 'Two']), [{ problem: 'answer_repeated', answer: 'AA' }])
  assert.deepEqual(draftAnswerIssues('single_choice', 'A', []), [{ problem: 'option_count', count: 0 }])
  assert.deepEqual(draftAnswerIssues('short_answer', 'Anything', []), [])

  const result = practiceSetFileSchema.safeParse({ title: 'Bank', questions: [{ type: 'true_false', stem: 'Is it?', answer: 'Maybe' }] })
  assert.equal(result.success, false)
  assert.deepEqual(result.error.issues.map(issue => issue.code === 'custom' ? issue.params : null), [{ problem: 'true_false_answer' }])
})

test('option letters cover every option a choice question can have', () => {
  assert.equal(optionLetters.length, draftQuestionChoices.max)
  assert.equal(optionLetters.join(''), 'ABCDEFGH')
  assert.equal(isChoiceAnswer('H', 'single_choice', draftQuestionChoices.max), true)
  assert.equal(isChoiceAnswer('I', 'single_choice', draftQuestionChoices.max), false)
})

test('a practice set holds at most the question limit', () => {
  const question = { type: 'fill_blank', stem: 'Blank', answer: 'x' }
  assert.equal(practiceSetFileSchema.safeParse({ title: 'Bank', questions: Array(practiceSetLimits.questions).fill(question) }).success, true)
  assert.equal(practiceSetFileSchema.safeParse({ title: 'Bank', questions: Array(practiceSetLimits.questions + 1).fill(question) }).success, false)
  assert.equal(practiceSetBytes([{ stem: 'é' }]), JSON.stringify([{ stem: 'é' }]).length + 1)
})

test('an import rejects malformed base64 and images that are not what they claim before uploading any', () => {
  const jpeg = png.replace('image/png', 'image/jpeg')
  for (const data of ['A', 'AA=', 'A===', 'AAAA====', 'iVBORw0KGgoAAAANSUhEUg'].map(encoded => `data:image/png;base64,${encoded}`).concat(jpeg)) {
    const question = { type: 'fill_blank', stem: 'Blank', answer: 'x', image: { data } }
    assert.equal(practiceSetFileSchema.safeParse({ title: 'Bank', questions: [question] }).success, false)
  }
})

test('option labels are removed from files and model output, not from options staff type', async () => {
  const { canonicalDraftQuestion, draftQuestionFields, draftQuestionSchema } = await import('../src/draft-question.ts')
  const question = { type: 'single_choice', stem: 'Who flew a kite?', options: ['A. B. Franklin', 'B. Volta'], answer: 'a', analysis: '' }
  assert.deepEqual(draftQuestionSchema.parse(question).options, ['B. Franklin', 'Volta'])
  const typed = draftQuestionFields.transform(canonicalDraftQuestion).parse({ ...question, options: ['B. Franklin', ' Volta '] })
  assert.deepEqual([typed.options, typed.answer], [['B. Franklin', 'Volta'], 'A'])
})
