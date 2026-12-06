import { QuestionType, type Question } from '@testready/shared'

const singleChoice = QuestionType.SingleChoice

/** The test fixture's practice set, which seeds and tests name by these values. */
export const constructionElectrician = {
  slug: '01a23f7f-1d4c-7c01-8a00-000000000001',
  version: 1,
  name: 'Construction Electrician',
}

/** The fixture set's questions. Ids are fixed UUIDv7 values; tests find a question by its `key`. */
export const electricianQuestions = [
  {
    key: 'dc-current', id: '01a23f7f-1d4c-7c01-8b00-000000000101',
    type: singleChoice,
    stem: 'An ideal 24 V DC source is connected across an 8 Ω resistor. What current flows through the resistor?',
    options: ['0.33 A', '3 A', '16 A', '192 A'],
    answer: 'B',
    analysis: 'By Ohm’s law, current equals voltage divided by resistance. **24 V ÷ 8 Ω = 3 A.**',
  },
  {
    key: 'parallel-resistance', id: '01a23f7f-1d4c-7c01-8b00-000000000102',
    type: singleChoice,
    stem: 'A 10 Ω resistor and a 15 Ω resistor are connected in parallel. What is their equivalent resistance?',
    options: ['6 Ω', '12.5 Ω', '25 Ω', '150 Ω'],
    answer: 'A',
    analysis: 'For two resistors in parallel, multiply their resistances and divide by their sum. **(10 × 15) ÷ (10 + 15) = 6 Ω.** The equivalent resistance is lower than either branch resistance.',
  },
  {
    key: 'resistive-power', id: '01a23f7f-1d4c-7c01-8b00-000000000103',
    type: singleChoice,
    stem: 'A purely resistive load draws 6 A RMS at 120 V RMS. How much real power does the load consume?',
    options: ['20 W', '114 W', '240 W', '720 W'],
    answer: 'D',
    analysis: 'A purely resistive load has a power factor of 1. Real power is **120 V × 6 A × 1 = 720 W.**',
  },
  {
    key: 'transformer-ratio', id: '01a23f7f-1d4c-7c01-8b00-000000000104',
    type: singleChoice,
    stem: 'An ideal transformer has 500 primary turns and 50 secondary turns. If the primary voltage is 240 V AC, what is the secondary voltage?',
    options: ['12 V', '48 V', '24 V', '2,400 V'],
    answer: 'C',
    analysis: 'The secondary-to-primary voltage ratio equals the turns ratio, **50 ÷ 500 = 0.1**. The secondary voltage is **240 V × 0.1 = 24 V**.',
  },
] satisfies (Question & { key: string })[]
