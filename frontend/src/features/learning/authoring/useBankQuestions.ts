import { onScopeDispose, shallowReactive } from 'vue'
import type { CatalogVersion, QuizQuestionRef } from '@testready/shared'
import { authoring } from './api'
import { practiceEditionKey } from './lecturePractice'

export interface BankQuestion { id: string; stem: string }

/**
 * The questions of the learning's practice sets, as a lecture's editor shows them: in the question pickers and in the
 * deck's quiz previews. Each set is fetched once for the editor. A failed fetch stays failed until the author retries it
 * in a picker, so previews that render often never repeat a failing request.
 */
export function useBankQuestions(learningId: string) {
  const aborter = new AbortController()
  onScopeDispose(() => aborter.abort())
  const sets = shallowReactive(new Map<string, readonly BankQuestion[] | 'failed'>())
  const requests = new Map<string, Promise<readonly BankQuestion[]>>()

  /** Fetches the set's questions, or joins the fetch under way. After a failure, this is the retry. */
  function load({ slug, version }: CatalogVersion) {
    const key = practiceEditionKey({ slug, version })
    const pending = requests.get(key)
    if (pending) return pending
    const request = authoring.questions(learningId, { slug, version }, aborter.signal).then(({ questions }) => {
      sets.set(key, questions)
      return questions
    }, (error: unknown) => {
      if (!aborter.signal.aborted) sets.set(key, 'failed')
      throw error
    }).finally(() => requests.delete(key))
    requests.set(key, request)
    return request
  }

  /** The set's questions once they have loaded. */
  function loaded(edition: CatalogVersion) {
    const set = sets.get(practiceEditionKey(edition))
    return set === 'failed' ? undefined : set
  }

  /** Whether the set's questions could not be loaded. */
  const failed = (edition: CatalogVersion) => sets.get(practiceEditionKey(edition)) === 'failed'

  return {
    load, loaded, failed,
    /** The chosen question's stem. Asking starts the set's first fetch; the failure is kept in `failed`. */
    stem(question: QuizQuestionRef) {
      if (!question.id) return undefined
      const key = practiceEditionKey(question)
      if (!sets.has(key) && !requests.has(key)) void load(question).catch(() => undefined)
      return loaded(question)?.find(entry => entry.id === question.id)?.stem
    },
  }
}

export type BankQuestions = ReturnType<typeof useBankQuestions>
