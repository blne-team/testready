import type { LessonNarration } from '@testready/shared'
import { readWhole } from '@/app/requests/paging'

/** A page of a lesson's pages as the Worker answers it, to learners and to authors alike. */
interface LessonPagesPart {
  revision: number
  pages: unknown[]
  narration: LessonNarration | null
  nextCursor: string | null
}

/**
 * A lecture read with its lesson's pages whole: `first` reads the lecture with the first page of its pages (`lesson`), and
 * `next` the page after the one whose `nextCursor` is `cursor`. A page of another revision means the lesson changed between
 * two reads, and it is read again from the lecture (`readWhole`). Answers the lecture read the pages are whole at, every
 * page read after it, the lesson's pages and the narration they carry (null when none carries any).
 */
export async function readLesson<Read extends { lesson: Part }, Part extends LessonPagesPart>(first: (signal: AbortSignal) => Promise<Read>,
  next: (cursor: string, signal: AbortSignal) => Promise<Part>, signal: AbortSignal) {
  let read: Read | undefined
  const { rows: parts } = await readWhole(async (cursor, abort) => cursor === null ? (read = await first(abort)).lesson : next(cursor, abort),
    (part: Part) => ({ revision: part.revision, rows: [part] }), signal)
  const narrated = parts.flatMap(part => part.narration ? [part.narration] : [])
  return {
    read: read!, parts, pages: parts.flatMap(part => part.pages) as Part['pages'],
    narration: narrated.length ? Object.assign({}, ...narrated) as LessonNarration : null,
  }
}
