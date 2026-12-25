import { boardObjectText, type BoardObject, type LearnerObject } from '@testready/shared'
import { markdownWords } from '@/ui/text/markdown'

/** An object's name for people: the first line of its words without Markdown, or its kind when it has none. */
export function objectLabel(item: BoardObject | LearnerObject) {
  return markdownWords(boardObjectText(item)).split('\n').find(line => line.trim())?.trim() ?? item.kind
}
