import type { CoursePack } from '../../../scripts/catalog/learning-pack.ts'

/** The smallest course pack: one practice set, one study guide, one exam, and a learning in `learning.json`. */
export const coursePack: CoursePack = {
  collection: { id: '01a25000-0000-7000-8000-000000000001', title: 'Course pack fixture' },
  practiceSets: [{
    slug: '01a25000-0000-7000-8000-000000000010',
    title: 'Circuit basics',
    questions: [
      {
        id: '01a25000-0000-7000-8000-000000000011',
        item: {
          prompt: 'A 12 V source drives a 4 Ω resistor. What current flows?',
          interaction: { kind: 'choice', options: [
            { text: '0.33 A', feedback: 'That is resistance divided by voltage; Ohm’s law divides voltage by resistance.' },
            { text: '3 A', correct: true },
            { text: '16 A', feedback: 'That adds the two values; current is voltage divided by resistance.' },
            { text: '48 A', feedback: 'That multiplies them, which gives no current; divide voltage by resistance.' },
          ] },
          explanation: 'Current is voltage divided by resistance: **12 V ÷ 4 Ω = 3 A.**',
        },
      },
      {
        id: '01a25000-0000-7000-8000-000000000012',
        item: {
          prompt: 'A load draws 2 A at 120 V. How much power does it use?',
          interaction: { kind: 'choice', options: [{ text: '60 W' }, { text: '122 W' }, { text: '240 W', correct: true }, { text: '480 W' }] },
          explanation: 'Power is voltage times current: **120 V × 2 A = 240 W.**',
        },
      },
      {
        id: '01a25000-0000-7000-8000-000000000013',
        item: {
          prompt: 'The unit of electrical resistance is the ___.',
          interaction: { kind: 'textEntry', blanks: [{ accepted: ['ohm', 'Ω'] }] },
          explanation: 'Resistance is measured in **ohms** (Ω), after Georg Ohm.',
        },
      },
    ],
  }],
  materials: [{
    id: '01a25000-0000-7000-8000-000000000020',
    title: 'Circuit basics guide',
    edition: 'Course pack fixture',
    sourceUrl: '',
    practiceSetIds: ['01a25000-0000-7000-8000-000000000010'],
    sections: [
      { id: '01a25000-0000-7000-8000-000000000021', locator: '1 Current', text: 'Current is the rate at which charge flows. Ohm’s law gives the current through a resistor: the voltage across it divided by its resistance.', format: 'plain' },
      { id: '01a25000-0000-7000-8000-000000000022', locator: '2 Power', text: 'Power is the rate at which a load uses energy. For a resistive load it is the voltage across the load times the current through it.', format: 'plain' },
    ],
  }],
  exams: [{
    id: '01a25000-0000-7000-8000-000000000030', title: 'Circuit basics check', minutes: 10, passPercent: 50,
    sections: [{ setId: '01a25000-0000-7000-8000-000000000010', count: 2 }],
  }],
}
