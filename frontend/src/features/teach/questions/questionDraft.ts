import { toRaw } from 'vue'
import { item, newId, type Question } from '@testready/shared'
import type { SchemaIssue } from '@/app/requests/schemaIssues'

export const blankQuestion = (): Question =>
  ({ id: newId(), item: { prompt: '', interaction: { kind: 'choice', multiple: false, options: [{ id: 'a', text: '', correct: true }, { id: 'b', text: '', correct: false }] } } })

/** A question as it is saved: a blank's empty lines are no accepted answers. */
export function trimmed(question: Question): Question {
  const { interaction } = question.item
  if (interaction.kind !== 'textEntry') return question
  return { ...question, item: { ...question.item, interaction: { ...interaction, blanks: interaction.blanks.map(blank => ({ accepted: blank.accepted.filter(answer => answer.trim()) })) } } }
}

/** An edit makes a new question, so what was found in one holds for as long as it exists. A set may have thousands. */
const found = new WeakMap<Question, readonly SchemaIssue[]>()
/** What keeps a question from being saved, as the Worker would say. */
export function issuesOf(question: Question): readonly SchemaIssue[] {
  const raw = toRaw(question)
  let issues = found.get(raw)
  if (!issues) {
    issues = item.safeParse(trimmed(raw).item).error?.issues ?? []
    found.set(raw, issues)
  }
  return issues
}
