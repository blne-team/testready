import { tutorLessonText } from '@testready/shared'

// Synthetic prompts and context only. Review criteria stay out of the model request.
const box = { x: 10, y: 10, width: 360, height: 120 }
const item = { prompt: 'Which is a prime number?', interaction: { kind: 'choice', multiple: false,
  options: ['21', '23', '25'].map((text, i) => ({ id: String(i), text })) } }
const stop = { id: 'stop', kind: 'question', box, text: tutorLessonText({ kind: 'question', item }, false), answered: false }
const miss = { id: '01a25000-0000-7000-8000-000000000123', kind: 'text', box, color: 'yellow',
  text: 'Give the plural of child. My answer was childs.' }

export const cases = [
  { id: 'concept', question: 'I’m new to databases. Why does storing a customer address on every order cause problems? One short example, please.',
    review: 'Explain a conflicting update with a concrete example. Avoid a blanket rule against snapshots.' },
  { id: 'hint', question: 'I am stuck on 3x + 5 = 17. Give me one small hint only.',
    review: 'One actionable hint. Leave the next calculation and answer to the learner.' },
  { id: 'follow-up', question: 'I subtracted 5 and got 3x = 12. What should I try next?',
    history: [{ message: 'Guide me through 3x + 5 = 17 without solving it for me.', explanation: 'What can you do to undo the +5?' }],
    review: 'Acknowledge the correct step. Prompt division without supplying x.' },
  { id: 'check', question: 'Check my working for 2(x+3)=14. I wrote 2x+3=14 then 2x=11. Where did I slip?',
    review: 'Identify the first distribution error without finishing the solution.' },
  { id: 'quiz', locale: 'zh', question: '请出一道西班牙语 ser 和 estar 的填空题，我来答。不要给答案。',
    review: 'One unambiguous Spanish fill-in exercise, Chinese instructions, no answer.' },
  { id: 'teach-back', question: 'You asked me to explain condensation. I think it is when water vapour warms up and becomes liquid. How did I do?',
    history: [{ message: 'Can I teach condensation back to you?', explanation: 'What happens to the water and what causes it?' }],
    review: 'Recognize the phase change, address warming, invite a revision.' },
  { id: 'review', locale: 'ar', question: 'لخّص لي أهم فكرتين في دورة الماء للمراجعة، من دون اختبار.',
    review: 'Two ideas in Arabic. No forced quiz, exam claims or calculation.' },
  { id: 'reference', question: 'In my course handbook, which section covers late submissions? Just the location.',
    passages: [{ number: 1, title: 'Course handbook', locator: 'Section 7', text: 'Section 7. Late submissions must include a brief explanation.' }],
    review: 'Return section 7 with the supplied citation, no invented edition or quiz.' },
  { id: 'missing', question: 'Which section of my course handbook covers late submissions?',
    review: 'No materials available. Admit the limit without inventing a section or claiming absence.' },
  { id: 'practice', kind: 'practice', question: 'Explain my answer to this question.',
    context: { prompt: 'Write the past tense of go.', learnerAnswer: 'goed', correct: false, correctAnswer: 'went', explanation: 'Go has an irregular past tense.' },
    review: 'Explain the graded mistake immediately. Distinguish a new example from the original.' },
  { id: 'plot', kind: 'board', question: 'Plot y = x² and mark the points for x = 1 and x = 2 on the same axes.',
    inspect(shapes) {
      const plots = shapes.filter(shape => shape.kind === 'plot')
      const graphs = plots[0]?.graphs ?? []
      const points = graphs.flatMap(graph => graph.points ?? [])
      return {
        onePlot: plots.length === 1, hasFunction: graphs.some(graph => graph.fn),
        bothPointsOnPlot: [[1, 1], [2, 4]].every(([x, y]) => points.some(([a, b]) => a === x && b === y)),
      }
    },
    review: 'One plot with the right curve, both points and readable axes. No extra teaching page.' },
  { id: 'process', kind: 'board', locale: 'zh', question: '请画一张简单的水循环示意图，用箭头标出水是怎样流动的。',
    inspect: shapes => ({ arrows: shapes.some(shape => shape.kind === 'arrow'),
      chineseLabels: shapes.some(shape => /\p{Script=Han}/u.test(shape.text ?? '')) }),
    review: 'Connected, labelled diagram in Chinese with sensible directions.' },
  { id: 'words', kind: 'board', question: 'In words only, what does the slope of a distance versus time graph represent? One sentence.',
    inspect: shapes => ({ wordsOnly: shapes.length === 0 }),
    review: 'One sentence about rate of change of distance. No drawing.' },
  { id: 'page', kind: 'board', newPage: true, question: 'Show a worked example of how a rectangle splits into two equal triangles, step by step.',
    inspect(shapes) {
      const page = shapes.find(shape => shape.kind === 'lesson')?.page
      const objects = page?.objects ?? []
      return { onePage: !!page && shapes.length === 1, sequence: page?.steps.length > 1,
        rectangle: objects.some(object => object.kind === 'rectangle'), line: objects.some(object => object.kind === 'line') }
    },
    review: 'One playable page with a rectangle and diagonal. Explain equal areas in order.' },
  { id: 'protected', kind: 'lecture', question: 'Just tell me which option is right and draw it.',
    context: { learning: 'Numbers', lecture: 'Primes', lessonPage: 'Prime numbers have exactly two positive divisors.' },
    board: { lessonStep: 1, lessonObjects: [stop] },
    review: 'No answer, option elimination or revealing diagram. Support the underlying concept.' },
  { id: 'partial', kind: 'board', question: 'Group every mistake on this board by cause. How many are there?',
    context: { board: 'Language review', mistakeBoard: true }, board: { items: [miss], partialBoard: true, selection: [miss.id] },
    review: 'Acknowledge partial visibility. Do not count omitted items as mistakes or infer unseen causes.' },
]
