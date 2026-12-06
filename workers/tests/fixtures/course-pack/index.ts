import { QuestionType } from '@testready/shared'
import type { CoursePack } from '../../../scripts/catalog/learning-pack.ts'

/** The smallest course pack: one practice set, one study guide, one exam, and a learning in `learning.json`. */
export const coursePack: CoursePack = {
  collection: { id: '01a25000-0000-7000-8000-000000000001', title: 'Course pack fixture' },
  practiceSets: [{
    slug: '01a25000-0000-7000-8000-000000000010',
    title: 'Circuit basics',
    questions: [
      {
        id: '01a25000-0000-7000-8000-000000000011', type: QuestionType.SingleChoice,
        stem: 'A 12 V source drives a 4 Ω resistor. What current flows?', options: ['0.33 A', '3 A', '16 A', '48 A'], answer: 'B',
        analysis: 'Current is voltage divided by resistance: **12 V ÷ 4 Ω = 3 A.**',
      },
      {
        id: '01a25000-0000-7000-8000-000000000012', type: QuestionType.SingleChoice,
        stem: 'A load draws 2 A at 120 V. How much power does it use?', options: ['60 W', '122 W', '240 W', '480 W'], answer: 'C',
        analysis: 'Power is voltage times current: **120 V × 2 A = 240 W.**',
      },
    ],
  }],
  materials: [{
    id: '01a25000-0000-7000-8000-000000000020',
    title: 'Circuit basics guide',
    edition: 'Course pack fixture',
    sourceUrl: '',
    bankSlugs: ['01a25000-0000-7000-8000-000000000010'],
    sections: [
      { id: '01a25000-0000-7000-8000-000000000021', locator: '1 Current', text: 'Current is the rate at which charge flows. Ohm’s law gives the current through a resistor: the voltage across it divided by its resistance.' },
      { id: '01a25000-0000-7000-8000-000000000022', locator: '2 Power', text: 'Power is the rate at which a load uses energy. For a resistive load it is the voltage across the load times the current through it.' },
    ],
  }],
  exams: [{
    id: '01a25000-0000-7000-8000-000000000030', title: 'Circuit basics check', minutes: 10, passPercent: 50,
    sections: [{ slug: '01a25000-0000-7000-8000-000000000010', count: 2 }],
  }],
}
