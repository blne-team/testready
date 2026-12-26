import { env } from 'cloudflare:workers'
import { item, newId, type ItemInput, type ItemResponse, type Question } from '@testready/shared'

export const sql = (query: string, ...args: unknown[]) => env.DB.prepare(query).bind(...args).run()

/** The rows D1 reads for the statements `work` runs, as it counts them toward the day's allowance. */
export async function rowsRead(work: (db: D1Database) => Promise<unknown>) {
  let read = 0
  const bare = new WeakMap<object, D1PreparedStatement>()
  const counted = <R extends D1Result>(result: R) => {
    read += result.meta.rows_read
    return result
  }
  const wrapped = (statement: D1PreparedStatement): D1PreparedStatement => {
    const made = {
      bind: (...args: unknown[]) => wrapped(statement.bind(...args)),
      run: async () => counted(await statement.run()), all: async () => counted(await statement.all()),
      first: async (column?: string) => {
        const row = counted(await statement.all<Record<string, unknown>>()).results[0]
        return row ? column === undefined ? row : row[column] : null
      },
    } as D1PreparedStatement
    bare.set(made, statement)
    return made
  }
  await work({
    prepare: (query: string) => wrapped(env.DB.prepare(query)),
    batch: async (statements: D1PreparedStatement[]) => (await env.DB.batch(statements.map(statement => bare.get(statement)!))).map(counted),
  } as unknown as D1Database)
  return read
}

/**
 * A value for a field the site keeps unique, such as a group, profile or skill name or an email's local part: `label`
 * with the random end of a new id, since every test in a file shares its database. A kebab-case label stays a valid
 * tutor skill name.
 */
export const unique = (label: string) => `${label}-${newId().replaceAll('-', '').slice(-10)}`

/** The `count` column of the first row `query` returns. */
export const count = async (query: string, ...args: unknown[]) => (await env.DB.prepare(query).bind(...args).first<number>('count'))!

/** A question of a practice set with a new id: `written` read as an import reads it. */
const asQuestion = (written: ItemInput): Question => ({ id: newId(), item: item.parse(written) })

/** A choice of options `texts`, the ones at `correct` right; `multiple` lets the learner choose several. */
const choiceItem = (prompt: string, texts: string[], correct: number[], multiple = false, explanation = ''): ItemInput =>
  ({ prompt, explanation, interaction: { kind: 'choice', multiple, options: texts.map((text, index) => ({ text, correct: correct.includes(index) })) } })

/** Responses to a question: options chosen by letter (`'AC'`), blanks typed, or a written answer. */
export const choose = (letters: string): ItemResponse => ({ kind: 'choice', selected: [...letters.toLowerCase()].sort() })
export const typed = (...values: string[]): ItemResponse => ({ kind: 'textEntry', values })
export const written = (text: string): ItemResponse => ({ kind: 'extendedText', text })

/** One question of each form, as the application stores them; the written answer is judged by the model. */
export const mixedQuestions = (): Question[] => [
  asQuestion(choiceItem('What is constant in a series circuit?', ['Current', 'Power'], [0], false, 'One path carries one current.')),
  asQuestion(choiceItem('Which statements describe a series circuit?', ['One path', 'Two paths', 'Equal current'], [0, 2], true)),
  asQuestion(choiceItem('A series circuit has parallel paths.', ['True', 'False'], [1])),
  asQuestion({ prompt: 'The unit of resistance is the ___.', interaction: { kind: 'textEntry', blanks: [{ accepted: ['ohm'] }] } }),
  asQuestion({ prompt: 'Why must a circuit be closed?', interaction: { kind: 'extendedText', reference: 'A closed path is needed.' } }),
]

/**
 * A practice set save request (`practiceSetBatch`) that writes `questions` at their positions in one request, as the
 * editor's first save of a set does; a set learners practise unless `examOnly`.
 */
export const practiceSetSave = ({ questions, examOnly = false, ...draft }: {
  collectionId: string; title: string; examOnly?: boolean; questions: { id: string; item: ItemInput }[]; revision: number | null
}) => ({ ...draft, examOnly, questions: questions.map((question, position) => ({ ...question, position })), moved: [], removed: [] })

export const question = (prompt = 'Original question'): Question => asQuestion(choiceItem(prompt, ['First', 'Second'], [1], false, 'Explanation'))
