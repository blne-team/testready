import { uuidPattern } from '@testready/shared'

const everyId = new RegExp(uuidPattern.source.replace(/^\^|\$$/g, ''), 'gi')
/** The ids in what the assistant was told, which are the only ones it can link to. */
export const idsIn = (text: string) => text.match(everyId)?.map(id => id.toLowerCase()) ?? []

/**
 * `text` with only the links to pages of the organization, `pages`, that the assistant was told of: one it made up, or to
 * elsewhere, keeps its words and leads nowhere. Models write an address loosely, with a site before it or without its #,
 * so what follows the organization is put after our own `pages`.
 */
export function knownLinks(text: string, known: ReadonlySet<string>, pages: string) {
  const inside = `${pages.replace(/^#/, '')}/`
  return text.replace(/(?<!!)\[([^\]]*)\]\(((?:[^()]|\([^()]*\))*)\)/g, (_link, words: string, address: string) => {
    const at = address.indexOf(inside)
    const path = at < 0 ? '' : address.slice(at + inside.length).match(/^[\w/?=&-]+/)?.[0]
    return path && idsIn(path).every(id => known.has(id)) ? `[${words}](${pages}/${path})` : words
  })
}

// Some models write an id with hyphens that do not break.
const written = '[0-9a-f]{8}(?:[-\\u2011][0-9a-f]{4}){3}[-\\u2011][0-9a-f]{12}'
const [aside, bare] = [new RegExp(`\\s*(?<!\\])\\([^()\\n]*${written}[^()\\n]*\\)`, 'gi'), new RegExp(`(?<![/=])[\`'"]?${written}[\`'"]?`, 'gi')]
/** `text` without the ids it names beside its links, which say nothing to a person. */
export const withoutIds = (text: string) => text.replace(aside, '').replace(bare, '…')
