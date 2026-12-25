import { itemText, type AssistantPlace, type Item } from '@testready/shared'
import { Study } from '../../learning/study/study'
import type { RequestContext } from '../../platform/web/http'
import { Attempts } from '../../practice/repository'

/**
 * A question that waits for someone's answer is theirs (design/platform/assistant.md#what-does-not-change). A model told
 * so gives it away all the same now and then, so the Worker keeps the rule: the model is not told the options, and what it
 * says is compared with the solution before the person sees any of it.
 */

/** The questions that wait for their answer where they are, with their solutions, which only this comparison uses. */
export async function questionsWaiting(c: RequestContext, place: AssistantPlace, stops: readonly string[]): Promise<Item[]> {
  if (place.kind === 'attempt') {
    const state = await new Attempts(c.get('scope')).state(place.attemptId, '')
    return state?.item && !state.answered && !state.over ? [state.item] : []
  }
  if (place.kind !== 'lecture') return []
  const study = new Study(c)
  return (await Promise.all(stops.map(stop => study.stop(place.learningId, place.lectureId, stop)))).filter(item => item !== null)
}

const plain = (text: string) => text.normalize('NFKC').toLowerCase().replace(/[*_`$\\{}]/g, '').replace(/\s+/g, ' ').trim()
const literal = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
/** `text` stands in `inside` as words of its own. */
const stands = (text: string, inside: string) => new RegExp(`(?<![\\p{L}\\p{N}])${literal(text)}(?![\\p{L}\\p{N}])`, 'u').test(inside)

/** The right answers of an item as someone would write them. A written answer has no one form to look for. */
const solutions = ({ interaction }: Item) => interaction.kind === 'choice' ? interaction.options.filter(option => option.correct).map(option => option.text)
  : interaction.kind === 'textEntry' ? interaction.blanks.flatMap(blank => blank.accepted) : []

/** Whether `reply` says the solution of `item`, or works it out to its number. What the question itself says gives nothing away. */
export function givesAway(reply: string, item: Item) {
  const [said, asked] = [plain(reply), plain(item.interaction.kind === 'choice' ? item.prompt : itemText(item))]
  return solutions(item).map(plain).some(solution => {
    if (!solution || stands(solution, asked)) return false
    if (stands(solution, said)) return true
    const [number, ...more] = solution.match(/\d+(?:[.,]\d+)?/g) ?? []
    return !!number && !more.length && !stands(number, asked) && new RegExp(`[=≈]\\s*${literal(number)}(?![\\d]|[.,]\\d)`).test(said)
  })
}
