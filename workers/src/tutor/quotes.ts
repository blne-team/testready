import { tutorCitationMarks } from '@testready/shared'

/**
 * Quotation checks for tutor replies. A span the reply puts in quotation marks right before `[[source:N]]` claims to be
 * the words of passage N, so it keeps its quotation marks only when it appears there; otherwise the words stay as an
 * unquoted paraphrase with their citation.
 */

/** Opening and closing marks of the quotation styles a reply may use. */
const quotationMarks = [['"', '"'], ['“', '”'], ['„', '“'], ['‘', '’'], ['«', '»'], ['「', '」'], ['『', '』']] as const
/** The longest span checked as one quotation; longer quoted text is left as written. */
const quotationChars = 1000

const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const citations = `((?:\\s*${tutorCitationMarks.sources.source})+)`
const quoted = new RegExp(`(?:${quotationMarks.map(([open, close]) =>
  `${escaped(open)}([^${escaped(close)}\\n]{1,${quotationChars}})${escaped(close)}`).join('|')})(?=${citations})`, 'g')

/** Text compared as words: Unicode-normalized, typographic quotes and dashes made plain, whitespace collapsed, case folded. */
function comparable(text: string) {
  return text.normalize('NFKC').replace(/[‘’‚‛]/g, "'").replace(/[“”„‟]/g, '"')
    .replace(/[‐-―−]/g, '-').replace(/\s+/g, ' ').trim().toLowerCase()
}

/** Whether `quote` appears in `passage`; an ellipsis may stand for omitted words, so each part must appear in order. */
function quotedFrom(quote: string, passage: string) {
  const text = comparable(passage)
  const parts = comparable(quote).split(/…|\.{3}/).map(part => part.trim().replace(/[.,;:!?]+$/, '').trim()).filter(Boolean)
  let from = 0
  for (const part of parts) {
    const at = text.indexOf(part, from)
    if (at < 0) return false
    from = at + part.length
  }
  return parts.length > 0
}

/**
 * The reply `text` with quotation marks removed from every quoted span that is followed by `[[source:N]]` citations but
 * appears in none of the cited passages. `passage` gives a cited passage's text by number, or undefined when the
 * conversation has no such passage.
 */
export function verifiedQuotations(text: string, passage: (number: number) => string | undefined) {
  return text.replace(quoted, (match: string, ...groups: unknown[]) => {
    const quote = groups.slice(0, quotationMarks.length).find((group): group is string => typeof group === 'string')
    const cited = groups[quotationMarks.length] as string
    if (quote === undefined) return match
    const numbers = [...cited.matchAll(tutorCitationMarks.sources)].map(([, number]) => Number(number))
    return numbers.some(number => {
      const body = passage(number)
      return body !== undefined && quotedFrom(quote, body)
    }) ? match : quote
  })
}
