import type { TextCompletion } from '../ai/model'
import { Difficulty, QuestionType } from '../../../packages/shared/src/types'

/** A generation request the tools route has already validated against `learningToolLimits`. */
export interface GenerationRequest {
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
- EVERY question MUST be unique — do NOT generate two questions that test the same concept, fact, or sentence.
- Cover DIFFERENT parts of the document for each question. Avoid clustering questions on the same paragraph.
- Vary question wording, angles, and tested knowledge points.
- When the question stem or analysis refers to the document, ALWAYS use the specific document name provided — NEVER use vague phrases like "the document", "the text", "the passage", "the article", or "the material".

## Output Rules
1. Respond ONLY with a valid JSON array — no explanation, no markdown fences.
2. Each question object MUST have these required fields:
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

/** Asks the model for questions; the caller validates each one with `readDraftQuestion`. */
export async function generateQuestions(complete: TextCompletion, request: GenerationRequest): Promise<unknown[]> {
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
  return parseQuestions(await complete({ system: systemPrompt, prompt }))
}

function parseQuestions(response: string): unknown[] {
  const cleaned = response.trim().replace(/^```(?:json)?\s*\n?/i, '').replace(/\n?```\s*$/i, '')
  const start = cleaned.search(/[[{]/)
  const parsed: unknown = JSON.parse(start > 0 ? cleaned.slice(start) : cleaned)
  if (Array.isArray(parsed)) return parsed
  if (parsed && typeof parsed === 'object' && Array.isArray((parsed as { questions?: unknown }).questions)) {
    return (parsed as { questions: unknown[] }).questions
  }
  throw new Error('AI response is neither an array nor { questions: [...] }')
}
