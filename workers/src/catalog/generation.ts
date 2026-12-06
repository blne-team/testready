import { z } from 'zod'
import type { LearnerCompletion } from '../ai/learner-model'
import { draftQuestionSchema } from '@testready/shared'
import { Difficulty, learningToolLimits, QuestionType } from '@testready/shared'

/** A generation request the tools route has already validated against `learningToolLimits`. */
interface GenerationRequest {
  source: string
  sourceName: string
  typeCounts: Partial<Record<QuestionType, number>>
  difficulty: Difficulty
  language: string
}

const difficultyText: Record<Difficulty, string> = {
  [Difficulty.Easy]: 'easy questions suitable for beginners',
  [Difficulty.Medium]: 'moderate difficulty questions requiring understanding',
  [Difficulty.Hard]: 'challenging questions requiring deep analysis',
}

const systemPrompt = `You are an expert exam question generator. Generate questions based on the provided document content.

## Critical Rules (MUST follow)
- EVERY question MUST be unique — no two questions on the same topic, concept, fact, or sentence.
- Cover DIFFERENT parts of the document for each question. Avoid clustering questions on the same paragraph.
- Vary question wording, angles, and tested knowledge points. Prefer applying a rule, table or procedure to a concrete case over recalling a sentence, where the document supports it.
- When the document contains exam or practice questions, treat them as models, never as text to copy: keep the knowledge each one tests and its difficulty, but change the situation, the givens and the reasoning path, not only the numbers or names.
- Every wrong option MUST encode one specific, plausible mistake (such as a wrong rule or table, a misread condition, or a common calculation slip) and match the correct option in length, specificity, and phrasing.
- When the question stem or analysis refers to the document, ALWAYS use the specific document name provided — NEVER use vague phrases like "the document", "the text", "the passage", "the article", or "the material".

## Output Rules
1. Reply with a "questions" array.
2. Each question MUST have these fields:
   - "type": one of [${Object.values(QuestionType).join(', ')}]
   - "stem": the question text
   - "options": array of option strings without letter labels (required for single_choice/multi_choice; empty array for others)
   - "answer": the correct answer
   - "analysis": brief explanation of the answer (can be empty string for fill_blank/short_answer)
3. For single_choice: exactly 4 options, one correct; the answer MUST be the option letter only (e.g. "B"), never the option text.
4. For multi_choice: exactly 4 options, at least one correct; the answer MUST be the correct option letters (e.g. "A,C" or "AC"), never the option text.
5. For true_false: answer is "True" or "False".
6. For fill_blank: answer is the exact word/phrase to fill in.
7. For short_answer: answer is a concise reference answer.
8. All questions must be based on the document content.
9. Use the specified language for questions.`

const generated = z.object({ questions: z.array(draftQuestionSchema).min(1).max(learningToolLimits.questions) })

export async function generateQuestions(complete: LearnerCompletion, request: GenerationRequest) {
  const breakdown = Object.entries(request.typeCounts).map(([type, count]) => `${count} ${type} questions`)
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
  return questions
}
