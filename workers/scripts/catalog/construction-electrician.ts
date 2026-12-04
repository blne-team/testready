import type { Question, QuestionType } from '@testready/shared'

const singleChoice = 'single_choice' as QuestionType.SingleChoice

export const electricianQuestions = [
  {
    id: 'dc-current',
    type: singleChoice,
    stem: 'An ideal 24 V DC source is connected across an 8 Ω resistor. What current flows through the resistor?',
    options: ['0.33 A', '3 A', '16 A', '192 A'],
    answer: 'B',
    analysis: 'By Ohm’s law, current equals voltage divided by resistance. **24 V ÷ 8 Ω = 3 A.**',
  },
  {
    id: 'parallel-resistance',
    type: singleChoice,
    stem: 'A 10 Ω resistor and a 15 Ω resistor are connected in parallel. What is their equivalent resistance?',
    options: ['6 Ω', '12.5 Ω', '25 Ω', '150 Ω'],
    answer: 'A',
    analysis: 'For two resistors in parallel, multiply their resistances and divide by their sum. **(10 × 15) ÷ (10 + 15) = 6 Ω.** The equivalent resistance is lower than either branch resistance.',
  },
  {
    id: 'resistive-power',
    type: singleChoice,
    stem: 'A purely resistive load draws 6 A RMS at 120 V RMS. How much real power does the load consume?',
    options: ['20 W', '114 W', '240 W', '720 W'],
    answer: 'D',
    analysis: 'A purely resistive load has a power factor of 1. Real power is **120 V × 6 A × 1 = 720 W.**',
  },
  {
    id: 'transformer-ratio',
    type: singleChoice,
    stem: 'An ideal transformer has 500 primary turns and 50 secondary turns. If the primary voltage is 240 V AC, what is the secondary voltage?',
    options: ['12 V', '48 V', '24 V', '2,400 V'],
    answer: 'C',
    analysis: 'The secondary-to-primary voltage ratio equals the turns ratio, **50 ÷ 500 = 0.1**. The secondary voltage is **240 V × 0.1 = 24 V**.',
  },
] satisfies Question[]

export const transformerLesson = {
  topic: 'Transformers',
  title: 'Transformer turns ratios',
  objectives: 'Calculate secondary voltage from the turns ratio of an ideal transformer.',
  body: 'The **primary** winding receives the input voltage. The **secondary** winding supplies the output voltage. An ideal transformer has the same voltage per turn on both windings.\n\n### Worked example\n\nA winding with 600 primary turns receives 120 V AC. The secondary has 300 turns, so it has half as many turns and supplies **60 V AC**. Check the direction first. Fewer turns on the secondary should give a lower voltage.',
  source: 'For an ideal transformer, divide secondary turns by primary turns, then multiply by the primary voltage. The result is the secondary voltage. If the secondary has more turns than the primary, this ratio is greater than one and the voltage increases.',
  locator: 'Voltage and turns ratio',
} as const
