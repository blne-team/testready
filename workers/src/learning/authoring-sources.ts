import { newId, type LessonHeader, type LessonPage, type MaterialReference, type MaterialTextFormat } from '@testready/shared'
import { referencedSection, sectionRows } from '../catalog/materials'
import { onLessonPage } from '../platform/lesson-pages'
import { quotaUse, textStorageOf, textStorageRoom } from '../platform/quotas'
import { author, AuthoringStore, lectureReady, ofKind } from './authoring-store'
import { textUse } from './text-use'

/** A save of a lecture's draft lesson: its header, the ids of every page it is to hold in order, and the pages it writes. */
export interface LessonSave {
  header: LessonHeader
  order: string[]
  pages: LessonPage[]
}

// A lesson save's SQL over the lecture ?3, the order ?7 and the pages written ?8 (see `saveLesson`).
/** The pages the lesson would hold: the draft's pages the order keeps and does not replace, and the pages written. */
const candidatePages = `SELECT page.page FROM lecture_pages page WHERE ${onLessonPage('page', '?3', 'draft')}
    AND page.id IN (SELECT value FROM json_each(?7)) AND page.id NOT IN (SELECT json_extract(value, '$.id') FROM json_each(?8))
  UNION ALL SELECT value FROM json_each(?8)`
/** Every id of those pages, as rows `id`: each page's own, and its regions', objects' and steps'. */
const lessonIds = `SELECT json_extract(candidate.page, '$.id') AS id FROM (${candidatePages}) candidate
  UNION ALL SELECT json_extract(part.value, '$.id') FROM (${candidatePages}) candidate, json_each(candidate.page) field, json_each(field.value) part
    WHERE field.key IN ('regions', 'objects', 'steps')`
/** The ids used more than once in the lesson the save would leave, as rows `id`. */
const repeatedIds = `SELECT id FROM (${lessonIds}) GROUP BY id HAVING COUNT(*) > 1`
/**
 * The bytes the save adds to the draft's pages, as `lecture_pages.bytes` counts them: the pages written that the order
 * keeps (as `json` stores them), less the draft's pages they replace and those the order leaves out.
 */
const lessonGrowth = `((SELECT COALESCE(SUM(length(CAST(json(written.value) AS BLOB))), 0) FROM json_each(?8) written
    WHERE json_extract(written.value, '$.id') IN (SELECT value FROM json_each(?7)))
  - (SELECT COALESCE(SUM(page.bytes), 0) FROM lecture_pages page WHERE ${onLessonPage('page', '?3', 'draft')}
    AND (page.id IN (SELECT json_extract(value, '$.id') FROM json_each(?8)) OR page.id NOT IN (SELECT value FROM json_each(?7)))))`
/**
 * Learning `g`'s lessons may take the save: a staff learning's count toward no quota, and an own learning's toward its
 * owner's stored text (`textUse`).
 */
const lessonRoom = `(g.owner_id IS NULL OR ${textStorageRoom(textUse, 'g.owner_id', lessonGrowth)})`
/** The page ids the order names that are neither written nor among the draft's pages, as rows `want`. */
const unknownPages = `SELECT want.value AS want FROM json_each(?7) want
  WHERE want.value NOT IN (SELECT json_extract(value, '$.id') FROM json_each(?8))
    AND NOT EXISTS (SELECT 1 FROM lecture_pages page WHERE ${onLessonPage('page', '?3', 'draft')} AND page.id = want.value)`

/** A section of a published material of a learning's collection, with its text, as an author reads it to write a lesson. */
interface SectionText {
  materialId: string
  revision: number
  sectionId: string
  title: string
  locator: string
  text: string
  format: MaterialTextFormat
  /** The page of the material's original PDF the section's text comes from, when it has one. */
  page: number | null
}

/** What authors write from and the lesson writes that use it: section text, guide trials and lesson saves. */
export class AuthoringSources extends AuthoringStore {
  /**
   * What the tutor knows of a learning it is tried in with a draft guide, its draft title and description, while the
   * author may try its guide: staff with preview rights on its collection; null otherwise.
   */
  async guideTrial(learningId: string) {
    return this.db.prepare(`SELECT json_extract(g.draft, '$.title') AS learning, json_extract(g.draft, '$.description') AS description
      FROM learnings g WHERE g.id = ?3 AND ${author('previewGuide')}`)
      .bind(...await this.args(), learningId).first<{ learning: string; description: string }>()
  }

  /**
   * Saves the draft lesson at the expected revision: its header, the order of its pages (`order`, every page it is to
   * hold), and the pages `pages` writes, new or replacing the page of their id; a page `order` leaves out goes. The save
   * applies while the author may edit the lecture, every page `order` names is written now or kept, every id is unique in
   * the lesson, the lesson's pages cite only the collection's sections and show only the lecture's images, and in an own
   * learning its pages stay within the owner's text quota (`lessonRoom`). One guarded
   * batch: the lecture's row claims the save with a token, and the page rows change only under it. Returns the new
   * revision, or null when nothing changed.
   */
  async saveLesson(id: string, revision: number, save: LessonSave) {
    const token = newId()
    // ?3 the lecture, ?4 the revision read, ?5 this save, ?6 the header, ?7 the order, ?8 the pages written.
    const args = [...await this.args(), id, revision, token, JSON.stringify(save.header), JSON.stringify(save.order), JSON.stringify(save.pages)] as const
    const draft = `json_set(l.draft, '$.lesson', json(?6))`
    const claim = this.db.prepare(`UPDATE learning_lectures AS l SET draft = ${draft}, revision = revision + 1, write_token = ?5
      WHERE l.id = ?3 AND l.revision = ?4 AND EXISTS (SELECT 1 FROM learnings g WHERE g.id = l.learning_id AND ${author('edit')}
        AND ${lectureReady(draft, 'l.id', { pages: candidatePages })} AND ${lessonRoom})
        AND NOT EXISTS (${unknownPages}) AND NOT EXISTS (${repeatedIds})`).bind(...args)
    const claimed = 'EXISTS (SELECT 1 FROM learning_lectures WHERE id = ?3 AND write_token = ?5)'
    // D1 binds exactly the parameters a statement names, up to its last: the order (?7), or the pages written (?8).
    const throughOrder = args.slice(0, 7)
    const pages = [
      this.db.prepare(`DELETE FROM lecture_pages WHERE ${onLessonPage('lecture_pages', '?3', 'draft')}
        AND id NOT IN (SELECT value FROM json_each(?7)) AND ${claimed}`).bind(...throughOrder),
      this.db.prepare(`INSERT INTO lecture_pages (lecture_id, copy, id, position, page)
        SELECT ?3, 'draft', want.value, want.key, json(written.value) FROM json_each(?8) written
          JOIN json_each(?7) want ON want.value = json_extract(written.value, '$.id') WHERE ${claimed}
        ON CONFLICT (lecture_id, copy, id) DO UPDATE SET page = excluded.page, position = excluded.position`).bind(...args),
      this.db.prepare(`UPDATE lecture_pages SET position = (SELECT want.key FROM json_each(?7) want WHERE want.value = lecture_pages.id)
        WHERE ${onLessonPage('lecture_pages', '?3', 'draft')} AND ${claimed}`).bind(...throughOrder),
    ]
    const { row } = await this.write<{ revision: number }>(claim, { kind: 'lecture', id }, 'lecture.lesson_written', id, {
      then: pages, read: this.db.prepare('SELECT revision FROM learning_lectures WHERE id = ? AND write_token = ?').bind(id, token),
    })
    return row?.revision ?? null
  }

  /**
   * Why a lesson save the author may read was refused, beyond a stale revision: the images its pages show that the lecture
   * does not hold, the ids its pages repeat (within the lesson as the save would leave it), the pages its order names
   * that are neither written nor kept, and in an own learning the owner's stored text and quota when the save would take
   * them past it (`text`). Null when the author may not read the lecture, or it is no longer at `revision`.
   */
  async lessonRefusal(id: string, revision: number, save: LessonSave) {
    const row = await this.db.prepare(`SELECT
        (SELECT json_group_array(DISTINCT json_extract(object.value, '$.media')) FROM json_each(?8) written, json_each(written.value, '$.objects') object
          WHERE json_extract(object.value, '$.kind') = 'image' AND NOT EXISTS (SELECT 1 FROM lecture_images i
            WHERE i.lecture_id = l.id AND i.id = json_extract(object.value, '$.media'))) AS images,
        (SELECT json_group_array(DISTINCT id) FROM (${repeatedIds})) AS ids,
        (SELECT json_group_array(want) FROM (${unknownPages})) AS pages,
        CASE WHEN g.owner_id IS NOT NULL THEN (SELECT json_object('used', used, 'quota', quota)
          FROM ${textStorageOf(textUse, 'g.owner_id', lessonGrowth)} WHERE NOT storage.room) END AS text
      ${ofKind.lecture.from} WHERE l.id = ?3 AND l.revision = ?4 AND ${author('read')}`)
      .bind(...await this.args(), id, revision, null, null, JSON.stringify(save.order), JSON.stringify(save.pages))
      .first<{ images: string; ids: string; pages: string; text: string | null }>()
    return row && {
      images: JSON.parse(row.images) as string[], ids: JSON.parse(row.ids) as string[], pages: JSON.parse(row.pages) as string[],
      text: row.text ? quotaUse(JSON.parse(row.text) as { used: number; quota: number }) : null,
    }
  }

  /** The text of published material sections of learning ?3's collection, for writing its lessons. */
  async sectionTexts(learningId: string, references: MaterialReference[]) {
    const { results } = await this.db.prepare(`SELECT m.id AS materialId, m.published_revision AS revision,
        section.id AS sectionId, json_extract(m.publication, '$.title') AS title, section.locator, section.text, section.format, section.page
      FROM learnings g JOIN json_each(?4) ref JOIN materials m ON m.collection_id = g.collection_id
      JOIN ${sectionRows} ON ${referencedSection('ref')}
      WHERE g.id = ?3 AND ${author('read')}
      ORDER BY ref.key`).bind(...await this.args(), learningId, JSON.stringify(references)).all<SectionText>()
    return results
  }
}
