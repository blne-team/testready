import type { CanvasItem, LearningCanvas } from '../../../packages/shared/src/learning-canvas'
import { lessonPracticeRelease } from './learning-practice'
import { getCookie } from 'hono/cookie'
import type { LearningCollection, LearningLesson, LearningNotes, LearningSpace, LearningSpaceSummary, LessonInput, LessonMaterial, LessonReference, LessonSummary } from '../../../packages/shared/src/learning'
import type { CatalogVersion } from '../../../packages/shared/src/saas'
import type { LessonMedia } from '../../../packages/shared/src/lesson-media'
import { learningAccess, liveAccount } from './access-sql'
import { collectionAccess } from './catalog'
import { digest } from './digest'
import type { RequestContext } from './http'
import { SESSION_COOKIE } from './identity'
import { publishedSpaceFields, visibleLearningSpaces, visibleLessonSpace } from './learning-hierarchy'

const lessonFrom = 'FROM learning_lessons l JOIN collections c ON c.id = l.collection_id'
const publishedLesson = `l.published_revision IS NOT NULL AND c.archived_at IS NULL AND ${visibleLessonSpace}`
const summaries = `l.id, l.space_id AS spaceId, l.collection_id AS collectionId, c.title AS collectionTitle, l.published_revision AS revision,
  json_extract(l.publication, '$.title') AS title, json_extract(l.publication, '$.locale') AS locale,
  json_extract(l.publication, '$.position') AS position,
  EXISTS (SELECT 1 FROM learning_progress lp WHERE lp.lesson_id = l.id AND lp.user_id = ?1
    AND lp.revision = l.published_revision AND lp.completed = 1) AS completed`
const readAccess = `${publishedLesson} AND ${collectionAccess('?1')} AND ${liveAccount('?1', learningAccess('learning.read'), '?2')}`

const spaceFrom = 'FROM visible_learning_spaces v JOIN collections c ON c.id = v.collection_id'
const spaceAccess = `c.archived_at IS NULL AND ${collectionAccess('?1')}`
const spaceRead = `${spaceAccess} AND ${liveAccount('?1', learningAccess('learning.read'), '?2')}`
const materialFields = `json_extract(section.value, '$.id') AS id, m.id AS materialId, m.published_revision AS revision,
  json_extract(m.publication, '$.title') AS title, json_extract(m.publication, '$.locale') AS locale,
  json_extract(m.publication, '$.edition') AS edition, json_extract(m.publication, '$.sourceUrl') AS sourceUrl,
  json_extract(section.value, '$.locator') AS locator, json_extract(section.value, '$.text') AS text`
export const referenceJoins = (publication: string, start: 'JOIN' | 'FROM' = 'JOIN') => `${start} json_each(${publication}, '$.references') ref
  JOIN study_materials m ON m.id = json_extract(ref.value, '$.materialId')
    AND m.published_revision = json_extract(ref.value, '$.revision')
  JOIN collections source ON source.id = m.collection_id
  JOIN json_each(m.publication, '$.sections') section ON json_extract(section.value, '$.id') = json_extract(ref.value, '$.sectionId')`
export const sourceRead = `source.archived_at IS NULL AND ${collectionAccess('?1', 'source')}`

export interface LessonTeachingContext {
  id: string
  revision: number
  publication: LessonInput
  instructions: string | null
  guideRevision: number | null
}

type SpaceRow = LearningSpaceSummary & { collectionTitle: string }
type LessonRow = LessonSummary & { collectionTitle: string; completed: number }

export class LearningRepository {
  private readonly actor: string
  private readonly session: Promise<string>
  private readonly db: D1Database

  constructor(c: RequestContext) {
    this.actor = c.get('actor').id
    this.session = digest(getCookie(c, SESSION_COOKIE)!)
    this.db = c.env.DB
  }

  async list() {
    const parameters = [this.actor, await this.session] as const
    const [spaces, lessons] = await this.db.batch([
      this.db.prepare(`${visibleLearningSpaces} SELECT ${publishedSpaceFields}, c.title AS collectionTitle ${spaceFrom}
        WHERE ${spaceRead} ORDER BY c.title COLLATE NOCASE, c.id, position, title COLLATE NOCASE, v.id`).bind(...parameters),
      this.db.prepare(`${visibleLearningSpaces} SELECT ${summaries} ${lessonFrom}
        WHERE ${readAccess} ORDER BY position, title COLLATE NOCASE, l.id`).bind(...parameters),
    ])
    const collections = new Map<string, LearningCollection>()
    for (const { collectionTitle, ...space } of spaces.results as SpaceRow[]) {
      let collection = collections.get(space.collectionId)
      if (!collection) {
        collection = { id: space.collectionId, title: collectionTitle, spaces: [], lessons: [] }
        collections.set(space.collectionId, collection)
      }
      collection.spaces.push(space)
    }
    for (const { collectionTitle: _, completed, ...lesson } of lessons.results as LessonRow[]) {
      collections.get(lesson.collectionId)?.lessons.push({ ...lesson, completed: completed === 1 })
    }
    return [...collections.values()]
  }

  async space(id: string): Promise<LearningSpace | null> {
    const parameters = [this.actor, await this.session, id] as const
    const [details, materials, notes] = await this.db.batch([
      this.db.prepare(`${visibleLearningSpaces} SELECT ${publishedSpaceFields}, c.title AS collectionTitle,
        json_extract(v.publication, '$.description') AS description ${spaceFrom}
        WHERE v.id = ?3 AND ${spaceRead}`).bind(...parameters),
      this.db.prepare(`${visibleLearningSpaces} SELECT ${materialFields} ${spaceFrom} ${referenceJoins('v.publication')}
        WHERE v.id = ?3 AND ${spaceRead} AND ${sourceRead} ORDER BY ref.key`).bind(...parameters),
      this.db.prepare(`${visibleLearningSpaces} SELECT n.body, n.revision ${spaceFrom}
        JOIN learning_space_notes n ON n.space_id = v.id AND n.user_id = ?1 WHERE v.id = ?3 AND ${spaceRead}`).bind(...parameters),
    ])
    const row = details.results[0] as (SpaceRow & { description: string }) | undefined
    if (!row) return null
    return { ...row, materials: materials.results as LessonMaterial[], notes: (notes.results[0] as LearningNotes | undefined) ?? null }
  }

  async canvas(id: string): Promise<LearningCanvas | null> {
    const row = await this.db.prepare(`${visibleLearningSpaces} SELECT board.revision, board.items, note.body
      ${lessonFrom} LEFT JOIN learning_canvases board ON board.lesson_id = l.id AND board.user_id = ?1
      LEFT JOIN learning_space_notes note ON note.space_id = l.space_id AND note.user_id = ?1 AND board.items IS NULL
        AND l.id = (SELECT first.id FROM learning_lessons first WHERE first.space_id = l.space_id AND first.published_revision IS NOT NULL
          ORDER BY json_extract(first.publication, '$.position'), first.id LIMIT 1)
      WHERE l.id = ?3 AND ${readAccess}`).bind(this.actor, await this.session, id)
      .first<{ revision: number | null; items: string | null; body: string | null }>()
    if (!row) return null
    // Open previously written notes as the first editable card on a new canvas.
    const items: CanvasItem[] = row.items ? JSON.parse(row.items) : row.body ? [{
      id, kind: 'note', x: 40, y: -240, width: 260, height: 200, text: row.body, color: 'amber',
    }] : []
    return { revision: row.revision, items }
  }

  async saveCanvas(id: string, items: CanvasItem[], revision: number | null): Promise<LearningCanvas | null> {
    const row = await this.db.prepare(`${visibleLearningSpaces} INSERT INTO learning_canvases (user_id, lesson_id, items)
      SELECT ?1, l.id, ?4 ${lessonFrom} WHERE l.id = ?3 AND ${readAccess}
      AND (?5 IS NULL OR EXISTS (SELECT 1 FROM learning_canvases existing WHERE existing.user_id = ?1
        AND existing.lesson_id = l.id AND existing.revision = ?5))
      ON CONFLICT(user_id, lesson_id) DO UPDATE SET items = excluded.items, revision = learning_canvases.revision + 1
        WHERE learning_canvases.revision = ?5
      RETURNING revision`).bind(this.actor, await this.session, id, JSON.stringify(items), revision).first<{ revision: number }>()
    return row ? { ...row, items } : null
  }

  async spaceTeaching(id: string, operation: 'learning.read' | 'ai.lesson_explain' = 'ai.lesson_explain') {
    const row = await this.db.prepare(`${visibleLearningSpaces} SELECT v.published_revision AS revision,
      json_extract(v.publication, '$.title') AS title, json_extract(v.publication, '$.description') AS description,
      g.publication AS instructions, g.published_revision AS guideRevision,
      (SELECT json_group_array(json(ref.value) ORDER BY ref.key) ${referenceJoins('v.publication', 'FROM')}
        WHERE ${sourceRead}) AS referencesJson
      ${spaceFrom} LEFT JOIN learning_guides g ON g.collection_id = c.id
      WHERE v.id = ?3 AND ${spaceAccess} AND ${liveAccount('?1', learningAccess(operation), '?2')}`)
      .bind(this.actor, await this.session, id)
      .first<{ revision: number; title: string; description: string; instructions: string | null; guideRevision: number | null; referencesJson: string }>()
    if (!row) return null
    const { referencesJson, ...space } = row
    return { ...space, references: JSON.parse(referencesJson) as LessonReference[] }
  }

  async read(id: string): Promise<LearningLesson | null> {
    const parameters = [this.actor, await this.session, id] as const
    const [details, materials] = await this.db.batch([
      this.db.prepare(`${visibleLearningSpaces} SELECT ${summaries},
        json_extract(l.publication, '$.objectives') AS objectives,
        json_extract(l.publication, '$.body') AS body,
        json_extract(l.publication, '$.links') AS links,
        json_extract(l.publication, '$.media') AS media,
        (SELECT json_object('slug', r.slug, 'version', r.version, 'locale', r.locale, 'title', r.title)
          FROM catalog_releases r WHERE ${lessonPracticeRelease}
          AND ${liveAccount('?1', learningAccess('practice.write'), '?2')}) AS practice
        ${lessonFrom} WHERE l.id = ?3 AND ${readAccess}`).bind(...parameters),
      this.db.prepare(`${visibleLearningSpaces} SELECT ${materialFields} ${lessonFrom} ${referenceJoins('l.publication')}
        WHERE l.id = ?3 AND ${readAccess} AND ${sourceRead} ORDER BY ref.key`).bind(...parameters),
    ])
    const row = details.results[0] as (LessonRow & { objectives: string; body: string; links: string; media: string | null; practice: string | null }) | undefined
    if (!row) return null
    const { completed, links, media, practice, ...lesson } = row
    return {
      ...lesson, completed: completed === 1, links: JSON.parse(links),
      media: media ? JSON.parse(media) as LessonMedia : null, practice: practice && JSON.parse(practice), materials: materials.results as LessonMaterial[],
    }
  }

  async canPlayMedia(id: string, media: string, revision: number) {
    return !!await this.db.prepare(`${visibleLearningSpaces} SELECT 1 ${lessonFrom}
      WHERE l.id = ?3 AND l.published_revision = ?4 AND json_extract(l.publication, '$.media.id') = ?5 AND ${readAccess}`)
      .bind(this.actor, await this.session, id, revision, media).first()
  }

  async progress(id: string, revision: number, completed: boolean) {
    const result = await this.db.prepare(`${visibleLearningSpaces} INSERT INTO learning_progress (user_id, lesson_id, revision, completed)
      SELECT ?1, l.id, l.published_revision, ?5 ${lessonFrom}
      WHERE l.id = ?3 AND l.published_revision = ?4 AND ${readAccess}
      ON CONFLICT(user_id, lesson_id) DO UPDATE SET revision = excluded.revision, completed = excluded.completed`)
      .bind(this.actor, await this.session, id, revision, Number(completed)).run()
    return result.meta.changes === 1
  }

  async lessonTeaching(id: string, operation: 'learning.read' | 'ai.lesson_explain' = 'ai.lesson_explain'): Promise<LessonTeachingContext | null> {
    const row = await this.db.prepare(`${visibleLearningSpaces} SELECT l.id, l.published_revision AS revision, l.publication,
      g.publication AS instructions, g.published_revision AS guideRevision,
      (SELECT json_group_array(json(ref.value) ORDER BY ref.key) ${referenceJoins('l.publication', 'FROM')}
        WHERE ${sourceRead}) AS referencesJson
      ${lessonFrom} LEFT JOIN learning_guides g ON g.collection_id = c.id
      WHERE l.id = ?3 AND ${publishedLesson} AND ${collectionAccess('?1')}
        AND ${liveAccount('?1', learningAccess(operation), '?2')}`).bind(this.actor, await this.session, id)
      .first<Omit<LessonTeachingContext, 'publication'> & { publication: string; referencesJson: string }>()
    if (!row) return null
    const { referencesJson, ...lesson } = row
    return { ...lesson, publication: { ...JSON.parse(lesson.publication) as LessonInput, references: JSON.parse(referencesJson) } }
  }

  async practiceTeaching(collectionId: string, practice: CatalogVersion, questionId: string) {
    const row = await this.db.prepare(`${visibleLearningSpaces} SELECT g.publication AS instructions, g.published_revision AS guideRevision,
      l.id, l.published_revision AS lessonRevision, json_extract(l.publication, '$.references') AS referencesJson
      FROM collections c LEFT JOIN learning_guides g ON g.collection_id = c.id
      LEFT JOIN learning_lessons l ON l.collection_id = c.id AND l.published_revision IS NOT NULL AND ${visibleLessonSpace}
        AND (json_extract(l.publication, '$.practice.slug'), json_extract(l.publication, '$.practice.version'),
          json_extract(l.publication, '$.practice.locale')) = (?4, ?5, ?6)
        AND EXISTS (SELECT 1 FROM json_each(l.publication, '$.practice.questionIds') q WHERE q.value = ?7)
      WHERE c.id = ?3 AND c.archived_at IS NULL AND ${collectionAccess('?1')}
        AND ${liveAccount('?1', learningAccess('ai.practice_explain'), '?2')}`)
      .bind(this.actor, await this.session, collectionId, practice.slug, practice.version, practice.locale, questionId)
      .first<{ instructions: string | null; guideRevision: number | null; id: string | null;
        lessonRevision: number | null; referencesJson: string | null }>()
    return {
      id: row?.id ?? null, lessonRevision: row?.lessonRevision ?? null, guideRevision: row?.guideRevision ?? null,
      instructions: row?.instructions ?? null,
      references: row?.referencesJson ? JSON.parse(row.referencesJson) as LessonInput['references'] : [],
    }
  }
}
