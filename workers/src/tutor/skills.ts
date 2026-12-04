/**
 * Tutor skills follow the Agent Skills pattern: the agent sees each skill's name and description, and loads the full
 * instructions with the `use_skill` tool only when the learner's request calls for it. Skills shape how the tutor
 * answers; they never widen what it may read, which stays limited to the turn's authorized context and tools.
 */
export interface TutorSkill {
  name: string
  /** When to use the skill; shown to the agent on every turn. */
  description: string
  /** How to carry it out; returned by `use_skill`. */
  instructions: string
}

/** Every skill works from material the turn can see and says so when there is none. */
const grounding = 'Work from the lesson, selected sources, selected canvas items, retrieved study passages and the conversation. ' +
  'If none of these cover what the learner asked about, say what is missing and ask which topic to cover, or offer a general treatment clearly labelled as not based on their materials. ' +
  'Cite supporting passages with [[source:N]] when passages are available.'

export const tutorSkills: readonly TutorSkill[] = [
  {
    name: 'key-concepts',
    description: 'The learner wants the main ideas of a lesson, source or topic explained, or asks what matters most.',
    instructions: `Explain the most important concepts, in the order a learner should meet them. For each, give a plain definition, why it matters, and one worked example or application. Finish with common misconceptions that the material supports. ${grounding}`,
  },
  {
    name: 'study-guide',
    description: 'The learner asks how to study, prepare for an exam, or wants a plan or summary to revise from.',
    instructions: `Write a study guide: learning goals, a suggested sequence with what to read or practise at each step, key formulas or rules, and supported examples. Keep it scannable with headings and short lists. ${grounding}`,
  },
  {
    name: 'self-check',
    description: 'The learner wants to test their understanding, practise, or be quizzed.',
    instructions: `Write up to five self-check questions that cover the material at increasing difficulty, mixing recall and application. List all questions first, then the answers with brief explanations, so the learner can try before reading them. ${grounding}`,
  },
]

export const tutorSkillNames = tutorSkills.map(skill => skill.name) as [string, ...string[]]

export function findTutorSkill(name: string) {
  return tutorSkills.find(skill => skill.name === name)
}

/** The skill catalogue as it appears in the tutor's instructions. */
export function skillCatalog() {
  return ' Skills: when the request matches one of these, call use_skill with its name before answering and follow the instructions it returns.\n' +
    tutorSkills.map(skill => `- ${skill.name}: ${skill.description}`).join('\n')
}
