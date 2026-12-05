import { QuestionType, type LectureLink, type Question } from '@testready/shared'
import type { LectureStep } from '../../src/learning/card-layout'

/**
 * The local preview's learning example, built on the Construction Electrician collection: an original study guide, a
 * checkpoint question bank, and two learnings over the same resources. "Electrical fundamentals" is a full course whose
 * lectures are laid-out canvases with key points, a worked example and a prompt for the learner's own working; "Exam-week
 * sprint" is a short roadmap that ends in the collection's original practice set. Ids are fixed UUIDv7 values so a
 * reseeded preview keeps its links.
 */

const { SingleChoice: single, MultiChoice: multi, TrueFalse: trueFalse, FillBlank: fillBlank } = QuestionType

export const studyGuide = {
  id: '01a23f7f-1d4e-7136-9d51-b5a9251612a1',
  title: 'Electrical Fundamentals Study Guide',
  edition: 'Preview edition',
  sections: [
    {
      key: 'ohm', id: '01a23f7f-1d4e-7136-9d51-bbbf186c7c97', locator: '1. Ohm\'s law',
      text: 'Ohm\'s law relates the voltage across a resistance to the current through it: voltage equals current multiplied by resistance (V = I × R). Voltage is measured in volts (V), current in amperes (A) and resistance in ohms (Ω). Rearranged, current is voltage divided by resistance (I = V ÷ R) and resistance is voltage divided by current (R = V ÷ I). For example, a 24 V DC source across an 8 Ω resistor drives 24 ÷ 8 = 3 A. If the resistance stays the same, doubling the voltage doubles the current.',
    },
    {
      key: 'series', id: '01a23f7f-1d4e-7136-9d51-bd4b7850331f', locator: '2. Series circuits',
      text: 'In a series circuit there is only one path, so the same current flows through every component. The total resistance is the sum of the individual resistances. The source voltage divides across the resistors in proportion to their resistance, so the largest resistor has the largest voltage drop, and the drops add up to the source voltage. For example, 4 Ω and 6 Ω in series total 10 Ω; on a 20 V supply the current is 2 A, the 4 Ω resistor drops 8 V and the 6 Ω resistor drops 12 V.',
    },
    {
      key: 'parallel', id: '01a23f7f-1d4e-7136-9d51-c20a59f16338', locator: '3. Parallel circuits',
      text: 'In a parallel circuit every branch is connected across the same two points, so every branch has the same voltage. The branch currents add up to the total current drawn from the source. The equivalent resistance of two branches is their product divided by their sum, and it is always lower than the smallest branch resistance, because each added branch gives current another path. For example, 10 Ω and 15 Ω in parallel give (10 × 15) ÷ (10 + 15) = 6 Ω. Two equal resistors in parallel give half of one of them.',
    },
    {
      key: 'power', id: '01a23f7f-1d4e-7136-9d51-c4f1e2a3b5d7', locator: '4. Power in resistive loads',
      text: 'Power is the rate at which a load converts electrical energy, measured in watts (W). For a resistive load, power equals voltage multiplied by current (P = V × I). Substituting Ohm\'s law gives P = I² × R and P = V² ÷ R. A purely resistive load has a power factor of 1, so its real power is simply V × I: a heater drawing 6 A at 120 V uses 720 W. Because power depends on the square of the current, doubling the current through a fixed resistance makes it dissipate four times the power.',
    },
    {
      key: 'transformer', id: '01a23f7f-1d4e-7136-9d51-c6a8d9e0f1b2', locator: '5. Transformer turns ratio',
      text: 'An ideal transformer has the same voltage per turn on both windings, so the secondary voltage equals the primary voltage multiplied by the turns ratio (secondary turns ÷ primary turns). A step-down transformer has fewer secondary turns and gives a lower voltage; a step-up transformer has more secondary turns and gives a higher voltage. An ideal transformer delivers the power it receives, so when the voltage goes down the current goes up by the same ratio. For example, 500 primary turns and 50 secondary turns on 240 V give 240 × (50 ÷ 500) = 24 V.',
    },
    {
      key: 'checking', id: '01a23f7f-1d4e-7136-9d51-c8b3c4d5e6f7', locator: '6. Checking an answer',
      text: 'Before you trust a result, check three things. Units: volts come from amperes times ohms, watts from volts times amperes. Direction: a parallel combination must be smaller than its smallest branch, a step-down transformer must lower the voltage, and more resistance in the same circuit means less current. Size: estimate with round numbers first, so a heater on a household circuit draws amperes, not kiloamperes. An answer that fails any of these checks usually comes from an inverted ratio or a misplaced decimal point.',
    },
  ],
} as const

type SectionKey = typeof studyGuide.sections[number]['key']

/**
 * A short original slide deck kept as a material's original document: lectures show its slides in a slides player, and
 * each slide's text is a section, page by page, that the tutor can cite.
 */
export const slideDeck = {
  id: '01a23f7f-1d51-7c03-8e33-2a3b4c5d6e01',
  documentId: '01a23f7f-1d51-7c03-8e33-2a3b4c5d6e02',
  title: 'Electrical Fundamentals Slides',
  slides: [
    { key: 'ohm-triangle', id: '01a23f7f-1d51-7c03-8e33-2a3b4c5d6f01', title: "Ohm's law", lines: ['V = I × R', 'I = V ÷ R', 'R = V ÷ I', 'Volts, amperes, ohms: carry the units.'] },
    { key: 'series-parallel', id: '01a23f7f-1d51-7c03-8e33-2a3b4c5d6f02', title: 'Series and parallel', lines: ['Series: one path, same current, resistances add.', 'Parallel: same voltage, currents add.', 'Two in parallel: (R1 × R2) ÷ (R1 + R2).', 'A parallel total is below its smallest branch.'] },
    { key: 'power', id: '01a23f7f-1d51-7c03-8e33-2a3b4c5d6f03', title: 'Power', lines: ['P = V × I', 'P = I² × R', 'P = V² ÷ R', 'Double the current: four times the power.'] },
    { key: 'transformer', id: '01a23f7f-1d51-7c03-8e33-2a3b4c5d6f04', title: 'Transformer turns ratio', lines: ['Vs = Vp × (Ns ÷ Np)', 'Fewer secondary turns: step-down.', 'More secondary turns: step-up.', 'Power in = power out: current goes the other way.'] },
  ],
} as const

type SlideKey = typeof slideDeck.slides[number]['key']

export const checkpointBank = {
  slug: '01a23f7f-1d4c-7c01-8a00-000000000002',
  version: 1,
  title: 'Electrical fundamentals checkpoints',
  questions: [
    { key: 'ohm-voltage', id: '01a23f7f-1d4c-7c01-8b00-000000000201', type: single, stem: 'A current of 2 A flows through a 12 Ω resistor. What is the voltage across the resistor?', options: ['6 V', '14 V', '24 V', '0.17 V'], answer: 'C', analysis: 'V = I × R, so **2 A × 12 Ω = 24 V.**' },
    { key: 'ohm-current', id: '01a23f7f-1d4c-7c01-8b00-000000000202', type: single, stem: 'The voltage across a fixed resistor doubles. What happens to the current through it?', options: ['It halves', 'It stays the same', 'It doubles', 'It quadruples'], answer: 'C', analysis: 'With R fixed, I = V ÷ R is proportional to V, so **doubling V doubles I.**' },
    { key: 'series-current', id: '01a23f7f-1d4c-7c01-8b00-000000000203', type: single, stem: 'A 4 Ω and a 6 Ω resistor are connected in series across 20 V. What current flows?', options: ['2 A', '5 A', '8.3 A', '0.5 A'], answer: 'A', analysis: 'Series resistances add to **10 Ω**, so the current is **20 V ÷ 10 Ω = 2 A.**' },
    { key: 'series-drop', id: '01a23f7f-1d4c-7c01-8b00-000000000204', type: trueFalse, stem: 'In a series circuit, the resistor with the largest resistance has the largest voltage drop.', options: [], answer: 'True', analysis: 'The same current flows through each resistor, so each drop **I × R** is largest where R is largest.' },
    { key: 'parallel-equal', id: '01a23f7f-1d4c-7c01-8b00-000000000205', type: fillBlank, stem: 'Two 12 Ω resistors connected in parallel have an equivalent resistance of ___ Ω.', options: [], answer: '6', analysis: 'Equal branches in parallel give half of one branch: **12 ÷ 2 = 6 Ω.**' },
    { key: 'parallel-facts', id: '01a23f7f-1d4c-7c01-8b00-000000000206', type: multi, stem: 'Which statements are true for resistors connected in parallel?', options: ['Every branch has the same voltage', 'The branch currents add up to the total current', 'The equivalent resistance is larger than the largest branch', 'Every branch carries the same current'], answer: 'AB', analysis: 'Parallel branches share **the same voltage** and their **currents add**. The equivalent resistance is *smaller* than the smallest branch, and branch currents differ unless the resistances are equal.' },
    { key: 'power-current', id: '01a23f7f-1d4c-7c01-8b00-000000000207', type: single, stem: 'A 1,200 W resistive heater runs on 120 V. What current does it draw?', options: ['1.2 A', '10 A', '12 A', '100 A'], answer: 'B', analysis: 'I = P ÷ V, so **1,200 W ÷ 120 V = 10 A.**' },
    { key: 'power-square', id: '01a23f7f-1d4c-7c01-8b00-000000000208', type: trueFalse, stem: 'Doubling the current through a fixed resistor doubles the power it dissipates.', options: [], answer: 'False', analysis: 'P = I² × R, so doubling the current makes the power **four times** larger.' },
    { key: 'transformer-step-up', id: '01a23f7f-1d4c-7c01-8b00-000000000209', type: single, stem: 'An ideal transformer has 100 primary turns and 400 secondary turns, with 120 V applied to the primary. What is the secondary voltage?', options: ['30 V', '120 V', '480 V', '4,800 V'], answer: 'C', analysis: 'The turns ratio is **400 ÷ 100 = 4**, so the secondary voltage is **120 V × 4 = 480 V.**' },
    { key: 'transformer-current', id: '01a23f7f-1d4c-7c01-8b00-000000000210', type: fillBlank, stem: 'In an ideal step-down transformer, the secondary current is ___ than the primary current.', options: [], answer: 'greater', analysis: 'Power in equals power out, so when the voltage steps **down** the current steps **up**.' },
  ],
} satisfies { slug: string; version: number; title: string; questions: (Question & { key: string })[] }

type CheckpointKey = typeof checkpointBank.questions[number]['key']

/** One presented step of an example lecture; `sources` and `quiz` name the study guide sections and checkpoint questions by key. */
export interface ExampleStep extends Pick<LectureStep, 'title' | 'narration' | 'explanation' | 'keyPoints' | 'example' | 'diagram'> {
  sources: SectionKey[]
  /** A slide of the deck shown in a slides player in this step. */
  slide?: SlideKey
  quiz?: CheckpointKey
}

export interface ExampleLecture {
  id: string
  title: string
  objectives: string
  sources: SectionKey[]
  links: LectureLink[]
  /** A checkpoint from the checkpoint bank, or from the collection's original practice set, naming questions by key. */
  checkpoint: { bank: 'checkpoints'; questions: CheckpointKey[] } | { bank: 'original'; questions: string[] } | null
  steps: ExampleStep[]
}

export interface ExampleLearning {
  id: string
  title: string
  description: string
  sources: SectionKey[]
  guide: string
  modules: { id: string; title: string; description: string; lectures: ExampleLecture[] }[]
}

export const exampleLearnings: ExampleLearning[] = [
  {
    id: '01a23f7f-1d4d-760e-9ed1-61c86396eec4',
    title: 'Electrical fundamentals',
    description: 'Build the circuit, power and transformer calculations the Construction Electrician exam relies on. Press Present on a lecture to have it taught step by step; pause at any moment to ask the tutor, work on your own layer of the canvas, and answer each step\'s quiz as you reach it.',
    sources: ['ohm', 'series', 'parallel', 'power', 'transformer', 'checking'],
    guide: 'Identify the known values and units first. Ask the learner to write the formula before substituting, check the direction of every ratio, and estimate before calculating. When a learner shares working on the board, mark the first step that goes wrong and ask them to redo it, rather than giving the corrected result. When discussing a quiz answer, start from the reasoning the learner\'s choice suggests.',
    modules: [
      {
        id: '01a23f7f-1d4f-7a01-8c11-0a1b2c3d4e01', title: 'Circuits', description: 'Ohm\'s law, then how resistances combine in series and in parallel.',
        lectures: [
          {
            id: '01a23f7f-1d4f-7a01-8c11-0a1b2c3d4f01', title: 'Ohm\'s law', sources: ['ohm', 'checking'],
            objectives: 'Use V = I × R and its rearrangements to find voltage, current or resistance, with units, and predict how current changes when voltage changes.',
            links: [], checkpoint: { bank: 'checkpoints', questions: ['ohm-voltage', 'ohm-current'] },
            steps: [
              {
                title: 'Voltage pushes, resistance resists', sources: ['ohm'],
                narration: 'Every circuit calculation on this exam starts here. Think of voltage as the push that drives charge around a circuit, current as how much charge flows each second, and resistance as how hard the path is to get through. Watch the diagram: the push from the source drives a current, and the resistor limits it. More push, more current. More resistance, less current. Ohm\'s law puts those two sentences into one formula, V equals I times R.',
                explanation: 'Voltage (V, volts) is the electrical push, current (I, amperes) is the flow of charge, and resistance (R, ohms Ω) opposes the flow. Ohm\'s law ties them together:\n\nV = I × R',
                diagram: { nodes: [{ id: 'v', label: 'Voltage V (push)' }, { id: 'i', label: 'Current I (flow)' }, { id: 'r', label: 'Resistance R' }], edges: [{ from: 'v', to: 'i', label: 'drives' }, { from: 'r', to: 'i', label: 'limits' }] },
                keyPoints: ['Voltage is measured in volts, current in amperes, resistance in ohms.', 'V = I × R: voltage equals current times resistance.'],
                example: '', quiz: undefined,
              },
              {
                title: 'Rearranging the formula', sources: ['ohm', 'checking'], slide: 'ohm-triangle',
                narration: 'You will be given two of the three quantities and asked for the third, so you need all three forms. Cover the one you want and the other two tell you what to do: current is voltage divided by resistance, resistance is voltage divided by current. Now follow the worked example as it appears. Write the formula first, substitute with units, and only then calculate. Finally, check the size of the answer makes sense.',
                explanation: 'I = V ÷ R  (find the current)\nR = V ÷ I  (find the resistance)\nV = I × R  (find the voltage)\n\nAlways write the formula before substituting, and carry the units.',
                keyPoints: ['Pick the form that has the unknown on its own.', 'Substitute with units, then calculate.', 'Check the size: more resistance on the same voltage means less current.'],
                example: 'A 24 V DC source is connected across an 8 Ω resistor. Find the current.\n1. I = V ÷ R\n2. I = 24 V ÷ 8 Ω\n3. I = 3 A\nCheck: 3 A × 8 Ω = 24 V ✓',
                quiz: 'ohm-voltage',
              },
              {
                title: 'Predicting change', sources: ['ohm'],
                narration: 'Exam questions often ask what happens rather than how much. If the resistance stays the same, current is proportional to voltage: double the voltage and the current doubles, halve it and the current halves. You do not need numbers for this, only the formula. Try the quiz, and if you are unsure, ask the tutor to walk you through it.',
                explanation: 'With R fixed, I = V ÷ R grows and shrinks in step with V. With V fixed, more resistance means less current.',
                keyPoints: ['Fixed resistance: current is proportional to voltage.', 'Fixed voltage: current goes down as resistance goes up.'],
                example: 'A heater element of fixed resistance draws 5 A on 120 V. On 240 V it draws 2 × 5 A = 10 A, because the voltage doubled and R did not change.',
                quiz: 'ohm-current',
              },
            ],
          },
          {
            id: '01a23f7f-1d4f-7a01-8c11-0a1b2c3d4f02', title: 'Series and parallel resistance', sources: ['series', 'parallel', 'checking'],
            objectives: 'Combine resistances in series and in parallel, and predict how current and voltage divide.',
            links: [], checkpoint: { bank: 'checkpoints', questions: ['series-current', 'series-drop', 'parallel-equal', 'parallel-facts'] },
            steps: [
              {
                title: 'Series: one path', sources: ['series'],
                narration: 'In a series circuit there is only one path, so every bit of current goes through every component in turn. That is why the current is the same everywhere. The resistances simply add up. And because the same current flows through each resistor, the bigger resistor takes the bigger share of the voltage. Follow the example: the drops add back up to the supply.',
                explanation: 'One path: the same current flows through every resistor.\nTotal resistance: R = R1 + R2 + …\nThe supply voltage divides in proportion to resistance, and the drops add up to the supply.',
                diagram: { nodes: [{ id: 's', label: 'Supply 20 V' }, { id: 'a', label: 'R1 = 4 Ω' }, { id: 'b', label: 'R2 = 6 Ω' }], edges: [{ from: 's', to: 'a', label: '2 A' }, { from: 'a', to: 'b', label: '2 A' }] },
                keyPoints: ['Same current through every series resistor.', 'Series resistances add.', 'Largest resistor, largest voltage drop.'],
                example: '4 Ω and 6 Ω in series on 20 V:\n1. R = 4 + 6 = 10 Ω\n2. I = 20 V ÷ 10 Ω = 2 A\n3. Drops: 2 A × 4 Ω = 8 V and 2 A × 6 Ω = 12 V\nCheck: 8 V + 12 V = 20 V ✓',
                quiz: 'series-current',
              },
              {
                title: 'Parallel: shared voltage', sources: ['parallel'],
                narration: 'Now connect the resistors side by side. Each branch is across the same two points, so each branch sees the same voltage. Current splits between the branches and adds back up. Here is the key surprise: adding a branch gives current another path, so the total resistance goes down, and it always ends up lower than the smallest branch.',
                explanation: 'Every parallel branch has the same voltage.\nBranch currents add up to the total current.\nTwo branches: R = (R1 × R2) ÷ (R1 + R2), always below the smallest branch.',
                diagram: { nodes: [{ id: 's', label: 'Same voltage' }, { id: 'a', label: 'Branch 10 Ω' }, { id: 'b', label: 'Branch 15 Ω' }], edges: [{ from: 's', to: 'a', label: 'I1' }, { from: 's', to: 'b', label: 'I2' }] },
                keyPoints: ['Same voltage on every branch.', 'Currents add.', 'Two equal resistors in parallel give half of one.'],
                example: '10 Ω and 15 Ω in parallel:\nR = (10 × 15) ÷ (10 + 15) = 150 ÷ 25 = 6 Ω\nCheck: 6 Ω is below the smaller branch (10 Ω) ✓',
                quiz: 'parallel-equal',
              },
              {
                title: 'Telling them apart', sources: ['series', 'parallel', 'checking'], slide: 'series-parallel',
                narration: 'Most mistakes come from using the series rule on a parallel circuit. Ask one question first: is there one path, or several? One path means the same current and adding resistances. Several paths means the same voltage and a total below the smallest branch. Use the direction check: if your parallel answer is bigger than a branch, something is wrong.',
                explanation: 'One path → series: same current, add resistances.\nSeveral paths → parallel: same voltage, product over sum.',
                keyPoints: ['Ask first: one path or several?', 'A parallel total above any branch is always wrong.'],
                example: '', quiz: 'parallel-facts',
              },
            ],
          },
        ],
      },
      {
        id: '01a23f7f-1d4f-7a01-8c11-0a1b2c3d4e02', title: 'Power', description: 'How much power a resistive load uses, and why current matters most.',
        lectures: [
          {
            id: '01a23f7f-1d4f-7a01-8c11-0a1b2c3d4f03', title: 'Power in resistive loads', sources: ['power', 'checking'],
            objectives: 'Calculate real power with P = V × I, I² × R or V² ÷ R, and explain why doubling current quadruples power.',
            links: [], checkpoint: { bank: 'checkpoints', questions: ['power-current', 'power-square'] },
            steps: [
              {
                title: 'Three forms of the power formula', sources: ['power'], slide: 'power',
                narration: 'Power is how fast a load turns electrical energy into heat, light or motion, measured in watts. For a resistive load it is simply voltage times current. Combine that with Ohm\'s law and you get two more forms: current squared times resistance, and voltage squared over resistance. Choose the form that uses the two values you are given.',
                explanation: 'P = V × I\nP = I² × R\nP = V² ÷ R\nA purely resistive load has a power factor of 1, so its real power is V × I.',
                diagram: { nodes: [{ id: 'p', label: 'Power P (W)' }, { id: 'vi', label: 'V × I' }, { id: 'ir', label: 'I² × R' }, { id: 'vr', label: 'V² ÷ R' }], edges: [{ from: 'vi', to: 'p', label: '' }, { from: 'ir', to: 'p', label: '' }, { from: 'vr', to: 'p', label: '' }] },
                keyPoints: ['Power is measured in watts.', 'Pick the form that matches the values you know.'],
                example: 'A heater draws 6 A at 120 V. P = 120 V × 6 A = 720 W.',
                quiz: 'power-current',
              },
              {
                title: 'Why current matters most', sources: ['power', 'checking'],
                narration: 'Look at the middle form: current is squared. That means current has an outsized effect. Double the current through the same resistance and the power is not doubled, it is four times larger. This is why overloaded conductors overheat so quickly. Try the quiz: it is one of the most common traps on the exam.',
                explanation: 'P = I² × R, so with R fixed, power grows with the square of the current: 2 × the current gives 4 × the power.',
                keyPoints: ['Double the current, four times the power.', 'Overcurrent heats conductors fast.'],
                example: 'A 10 Ω resistor carrying 2 A dissipates 2² × 10 = 40 W. At 4 A it dissipates 4² × 10 = 160 W: four times as much.',
                quiz: 'power-square',
              },
            ],
          },
        ],
      },
      {
        id: '01a23f7f-1d4f-7a01-8c11-0a1b2c3d4e03', title: 'Transformers', description: 'Turns ratios, step-up and step-down, and checking the direction of an answer.',
        lectures: [
          {
            id: '01a23f7f-1d4f-7a01-8c11-0a1b2c3d4f04', title: 'Transformer turns ratios', sources: ['transformer', 'checking'],
            objectives: 'Calculate secondary voltage from the turns ratio of an ideal transformer, say whether it steps up or down, and predict the secondary current.',
            links: [], checkpoint: { bank: 'checkpoints', questions: ['transformer-step-up', 'transformer-current'] },
            steps: [
              {
                title: 'Volts per turn', sources: ['transformer'], slide: 'transformer',
                narration: 'An ideal transformer has the same voltage per turn on both windings. So the voltage on each side is proportional to its number of turns. To get the secondary voltage, multiply the primary voltage by the turns ratio: secondary turns over primary turns. Before you calculate, decide the direction: fewer secondary turns must give a lower voltage.',
                explanation: 'Vs = Vp × (Ns ÷ Np)\nFewer secondary turns → step-down (lower voltage).\nMore secondary turns → step-up (higher voltage).',
                diagram: { nodes: [{ id: 'p', label: 'Primary 500 turns, 240 V' }, { id: 'c', label: 'Core: same volts per turn' }, { id: 's', label: 'Secondary 50 turns, 24 V' }], edges: [{ from: 'p', to: 'c', label: '0.48 V/turn' }, { from: 'c', to: 's', label: '0.48 V/turn' }] },
                keyPoints: ['Same voltage per turn on both windings.', 'Decide step-up or step-down before calculating.'],
                example: '500 primary turns, 50 secondary turns, 240 V primary.\n1. Ratio = 50 ÷ 500 = 0.1\n2. Vs = 240 V × 0.1 = 24 V\nCheck: fewer secondary turns, lower voltage ✓',
                quiz: 'transformer-step-up',
              },
              {
                title: 'Current goes the other way', sources: ['transformer'],
                narration: 'An ideal transformer delivers the power it receives. Power is voltage times current, so if the voltage goes down, the current must go up by the same ratio to keep the power equal. A step-down transformer therefore gives a larger secondary current. This is a favourite exam question, so answer the quiz and explain it in your own words on your layer of the canvas.',
                explanation: 'Power in = power out, so Vp × Ip = Vs × Is.\nStep-down: voltage down, current up by the same ratio.',
                keyPoints: ['Power in equals power out in an ideal transformer.', 'Step-down transformers raise the current.'],
                example: '240 V to 24 V (ratio 0.1). If the primary draws 1 A, the secondary supplies 1 A ÷ 0.1 = 10 A, and 240 × 1 = 24 × 10 = 240 W on both sides ✓',
                quiz: 'transformer-current',
              },
            ],
          },
        ],
      },
    ],
  },
  {
    id: '01a23f7f-1d50-7b02-9d22-1a2b3c4d5e01',
    title: 'Exam-week sprint',
    description: 'A short roadmap for the week before the exam: rebuild the formula sheet from memory, then a timed run through the original practice set, and a Mistake board of whatever you missed.',
    sources: ['ohm', 'series', 'parallel', 'power', 'transformer', 'checking'],
    guide: 'The learner is close to the exam. Keep replies short and exam-focused: name the formula, the one check that catches the usual mistake, and move on. Turn every missed question into a short retry rather than a lecture.',
    modules: [
      {
        id: '01a23f7f-1d50-7b02-9d22-1a2b3c4d5e11', title: 'Final week', description: 'Rebuild the formulas, then test yourself under time.',
        lectures: [
          {
            id: '01a23f7f-1d50-7b02-9d22-1a2b3c4d5f01', title: 'Formula sheet from memory', sources: ['ohm', 'series', 'parallel', 'power', 'transformer'],
            objectives: 'Write every formula of the course from memory and say when each one applies.',
            links: [], checkpoint: null,
            steps: [
              {
                title: 'The whole course on one card', sources: ['ohm', 'series', 'parallel', 'power', 'transformer'],
                narration: 'Five formulas cover nearly every calculation on this exam. Read them once, then cover the canvas and write them on your own layer from memory. Select what you wrote and ask the tutor what is missing. Retrieval beats rereading.',
                explanation: 'V = I × R\nSeries: R = R1 + R2 + …\nTwo in parallel: R = (R1 × R2) ÷ (R1 + R2)\nP = V × I = I² × R = V² ÷ R\nVs = Vp × (Ns ÷ Np)',
                keyPoints: ['Cover the card and rewrite it from memory.', 'Say when each formula applies, not just what it is.'],
                example: '', quiz: 'ohm-voltage',
              },
            ],
          },
          {
            id: '01a23f7f-1d50-7b02-9d22-1a2b3c4d5f02', title: 'Timed practice', sources: ['checking'],
            objectives: 'Answer the original practice set under exam conditions, then review every miss.',
            links: [], checkpoint: { bank: 'original', questions: ['dc-current', 'parallel-resistance', 'resistive-power', 'transformer-ratio'] },
            steps: [
              {
                title: 'Exam conditions', sources: ['checking'],
                narration: 'Allow about a minute per question. Estimate before you calculate, then check units and direction after. When you finish, open this learning\'s records and turn your misses into a Mistake board to work through with the tutor.',
                explanation: 'About one minute per question. Estimate first; check units, direction and size after.',
                keyPoints: ['Estimate, calculate, check.', 'Turn misses into a Mistake board.'],
                example: '',
              },
            ],
          },
        ],
      },
    ],
  },
]
