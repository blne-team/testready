import type { Question, QuestionType } from '../../../packages/shared/src/types'

const singleChoice = 'single_choice' as QuestionType.SingleChoice

export const electricianQuestions = {
  en: [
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
  ],
  fr: [
    {
      id: 'dc-current',
      type: singleChoice,
      stem: 'Une source idéale de 24 V en courant continu est branchée aux bornes d’une résistance de 8 Ω. Quel courant traverse la résistance?',
      options: ['0,33 A', '3 A', '16 A', '192 A'],
      answer: 'B',
      analysis: 'Selon la loi d’Ohm, l’intensité du courant est égale à la tension divisée par la résistance. **24 V ÷ 8 Ω = 3 A.**',
    },
    {
      id: 'parallel-resistance',
      type: singleChoice,
      stem: 'Une résistance de 10 Ω et une résistance de 15 Ω sont branchées en parallèle. Quelle est leur résistance équivalente?',
      options: ['6 Ω', '12,5 Ω', '25 Ω', '150 Ω'],
      answer: 'A',
      analysis: 'Pour deux résistances en parallèle, divisez leur produit par leur somme. **(10 × 15) ÷ (10 + 15) = 6 Ω.** La résistance équivalente est inférieure à celle de chaque branche.',
    },
    {
      id: 'resistive-power',
      type: singleChoice,
      stem: 'Une charge purement résistive absorbe un courant efficace de 6 A sous une tension efficace de 120 V. Quelle puissance active consomme-t-elle?',
      options: ['20 W', '114 W', '240 W', '720 W'],
      answer: 'D',
      analysis: 'Le facteur de puissance d’une charge purement résistive est de 1. La puissance active vaut **120 V × 6 A × 1 = 720 W.**',
    },
    {
      id: 'transformer-ratio',
      type: singleChoice,
      stem: 'Un transformateur idéal comporte 500 spires au primaire et 50 au secondaire. Si la tension alternative au primaire est de 240 V, quelle est la tension au secondaire?',
      options: ['12 V', '48 V', '24 V', '2 400 V'],
      answer: 'C',
      analysis: 'Le rapport entre les tensions secondaire et primaire est égal au rapport du nombre de spires, soit **50 ÷ 500 = 0,1**. La tension secondaire vaut **240 V × 0,1 = 24 V**.',
    },
  ],
  zh: [
    {
      id: 'dc-current',
      type: singleChoice,
      stem: '将 8 Ω 电阻接在理想的 24 V 直流电源两端，流过电阻的电流是多少？',
      options: ['0.33 A', '3 A', '16 A', '192 A'],
      answer: 'B',
      analysis: '根据欧姆定律，电流等于电压除以电阻，即 **24 V ÷ 8 Ω = 3 A**。',
    },
    {
      id: 'parallel-resistance',
      type: singleChoice,
      stem: '将一个 10 Ω 电阻和一个 15 Ω 电阻并联，等效电阻是多少？',
      options: ['6 Ω', '12.5 Ω', '25 Ω', '150 Ω'],
      answer: 'A',
      analysis: '两个电阻并联时，等效电阻等于两者的乘积除以两者的和，即 **(10 × 15) ÷ (10 + 15) = 6 Ω**。结果小于任意一个支路的电阻。',
    },
    {
      id: 'resistive-power',
      type: singleChoice,
      stem: '一个纯电阻负载的电压有效值为 120 V，电流有效值为 6 A。它消耗的有功功率是多少？',
      options: ['20 W', '114 W', '240 W', '720 W'],
      answer: 'D',
      analysis: '纯电阻负载的功率因数为 1，因此有功功率为 **120 V × 6 A × 1 = 720 W**。',
    },
    {
      id: 'transformer-ratio',
      type: singleChoice,
      stem: '一个理想变压器的原边有 500 匝，副边有 50 匝。原边接入 240 V 交流电时，副边电压是多少？',
      options: ['12 V', '48 V', '24 V', '2,400 V'],
      answer: 'C',
      analysis: '副边与原边的电压比等于匝数比，即 **50 ÷ 500 = 0.1**。因此副边电压为 **240 V × 0.1 = 24 V**。',
    },
  ],
} satisfies Record<string, Question[]>

export const transformerLessons = {
  en: {
    topic: 'Transformers',
    title: 'Transformer turns ratios',
    objectives: 'Calculate secondary voltage from the turns ratio of an ideal transformer.',
    body: 'The **primary** winding receives the input voltage. The **secondary** winding supplies the output voltage. An ideal transformer has the same voltage per turn on both windings.\n\n### Worked example\n\nA winding with 600 primary turns receives 120 V AC. The secondary has 300 turns, so it has half as many turns and supplies **60 V AC**. Check the direction first. Fewer turns on the secondary should give a lower voltage.',
    source: 'For an ideal transformer, divide secondary turns by primary turns, then multiply by the primary voltage. The result is the secondary voltage. If the secondary has more turns than the primary, this ratio is greater than one and the voltage increases.',
    locator: 'Voltage and turns ratio',
  },
  fr: {
    topic: 'Transformateurs',
    title: 'Rapports de transformation',
    objectives: 'Calculer la tension au secondaire à partir du rapport des nombres de spires d’un transformateur idéal.',
    body: 'L’enroulement **primaire** reçoit la tension d’entrée. L’enroulement **secondaire** fournit la tension de sortie. Dans un transformateur idéal, la tension par spire est la même dans les deux enroulements.\n\n### Exemple résolu\n\nUn primaire de 600 spires reçoit 120 V CA. Le secondaire de 300 spires fournit **60 V CA**. Vérifiez le sens du rapport. Avec moins de spires au secondaire, la tension doit diminuer.',
    source: 'Pour un transformateur idéal, divisez le nombre de spires au secondaire par celui du primaire, puis multipliez par la tension au primaire. Vous obtenez la tension au secondaire. Si le secondaire comporte plus de spires, le rapport est supérieur à un et la tension augmente.',
    locator: 'Tension et nombre de spires',
  },
  zh: {
    topic: '变压器',
    title: '变压器匝数比',
    objectives: '根据理想变压器的匝数比计算副边电压。',
    body: '**原边**绕组接收输入电压，**副边**绕组输出电压。理想变压器两个绕组的每匝电压相同。\n\n### 例题\n\n原边有 600 匝，接入 120 V 交流电。副边有 300 匝，匝数减半，输出电压为 **60 V**。先判断升降压方向。副边匝数较少，电压也应较低。',
    source: '对于理想变压器，用副边匝数除以原边匝数，再乘以原边电压，即可求得副边电压。副边匝数大于原边匝数时，比值大于 1，副边电压升高。',
    locator: '电压与匝数比',
  },
} as const
