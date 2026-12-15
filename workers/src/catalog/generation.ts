import { z } from 'zod'
import type { LearnerCompletion } from '../ai/learner-model'
import { hasFormat, item, itemFormats, itemLimits, learningToolLimits, optionLetters, type Difficulty, type DraftGenerationInput, type Item, type ItemFormat } from '@testready/shared'

/** A generation request the tools route has already validated against `learningToolLimits`, in the content language. */
type GenerationRequest = DraftGenerationInput & { language: string }

const choices = `${itemLimits.options.min} to ${itemLimits.options.max} options`

const difficultyText: Record<Difficulty, string> = {
  easy: 'easy questions suitable for beginners',
  medium: 'moderate difficulty questions requiring understanding',
  hard: 'challenging questions requiring deep analysis',
}

/** How each form is written as an item. */
const formatText: Record<ItemFormat, string> = {
  single_choice: `interaction {"kind": "choice", "multiple": false} with ${choices}, exactly one with "correct": true`,
  multi_choice: `interaction {"kind": "choice", "multiple": true} with ${choices}, at least one with "correct": true`,
  true_false: 'interaction {"kind": "choice", "multiple": false} with exactly two options, the words for true and for false in the requested language, the right one with "correct": true',
  fill_blank: 'interaction {"kind": "textEntry"}: the prompt marks each blank as ___ and "blanks" lists, in order, the answers each blank accepts',
  short_answer: 'interaction {"kind": "extendedText"} with a concise "reference" answer that a grader compares written answers with',
}

const systemPrompt = `Task: generate exam questions from the provided document content.

## Requirements
- EVERY question MUST be unique — no two questions on the same topic, concept, fact, or sentence.
- Cover DIFFERENT parts of the document for each question. Avoid clustering questions on the same paragraph.
- Vary question wording, angles, and tested knowledge points. Prefer applying a rule, table or procedure to a concrete case over recalling a sentence, where the document supports it.
- When the document contains exam or practice questions, treat them as models, never as text to copy: keep the knowledge each one tests and its difficulty, but change the situation, the givens and the reasoning path, not only the numbers or names.
- Every wrong option MUST encode one specific, plausible mistake (such as a wrong rule or table, a misread condition, or a common calculation slip) and match the correct option in length, specificity, and phrasing. Give each option a one-sentence "feedback" saying why it is right or which mistake it encodes.
- When the prompt or explanation refers to the document, ALWAYS use the specific document name provided — NEVER use vague phrases like "the document", "the text", "the passage", "the article", or "the material".

## Output Rules
1. Reply with a "questions" array; each question has a "format" and an "item".
2. An item has a "prompt" (the question, Markdown), an "interaction", and an "explanation" of the answer.
3. Options are objects with "text", "correct" and "feedback"; an option's text has no letter label such as "A." or "(B)", which the app adds itself.
4. The forms:
${itemFormats.map(format => `   - ${format}: ${formatText[format]}`).join('\n')}
5. All questions must be based on the document content.
6. Use the specified language for questions.`

/** A letter label such as `A.`, `(B)` or `C、` before an option's text, which the app shows itself. */
const optionLabel = new RegExp(`^\\s*[（(]?\\s*[${optionLetters.join('')}]\\s*[.、．:：)）]`, 'i')
/** Whether no option of the item starts with a letter label. */
const unlabelled = (question: Item) => question.interaction.kind !== 'choice' || question.interaction.options.every(option => !optionLabel.test(option.text))

/** The result tool's schema: a result whose options carry letter labels is refused as a failed request, never rewritten. */
const generated = z.object({
  questions: z.array(z.object({ format: z.enum(itemFormats), item: item.refine(unlabelled, 'An option\'s text starts with a letter label') }))
    .min(1).max(learningToolLimits.questions),
})

/** Questions generated from the request's source, each an item of a form it asked for. */
export async function generateQuestions(complete: LearnerCompletion, request: GenerationRequest) {
  const breakdown = Object.entries(request.typeCounts).map(([format, count]) => `${count} ${format} questions`)
  const total = Object.values(request.typeCounts).reduce((sum, count) => sum + count, 0)
  const prompt = `Generate exactly the following breakdown of ${total} questions:
${breakdown.join('\n')}
Difficulty: ${difficultyText[request.difficulty]}
Language: ${request.language}${request.sourceName ? `
The document title is: ${request.sourceName}
When questions need to reference this document, use "${request.sourceName}" — do NOT say "the document" or "the text".` : ''}

DOCUMENT CONTENT:
${request.source}`
  const { questions } = await complete.object({ system: systemPrompt, prompt, schema: generated })
  return questions.filter(question => hasFormat(question.format, question.item)).map(question => ({ format: question.format, item: question.item }))
}
