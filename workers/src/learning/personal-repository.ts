import { getCookie } from 'hono/cookie'
import { personalLearningLimits, type CanvasItem, type LearningCanvas, type LessonReference, type PersonalCanvasSummary, type PersonalSource, type PersonalSpace, type PersonalSpaceSummary, type StudyMaterialInput } from '@testready/shared'
import { learningAccess, liveAccount } from '../platform/access-sql'
import { digest } from '../platform/digest'
import type { RequestContext } from '../platform/http'
import { SESSION_COOKIE } from '../platform/identity'
import { visibleLearningSpace, visibleLearningSpaces } from './hierarchy'
import { lessonPracticeRelease } from './practice-link'
import { materialPassages } from '../catalog/material-text'

import { ownedLearningSpace, personalTopicReferences, topicJoin, visibleTopic } from './personal-scope'

const canvasFields = 'b.id, b.title, b.goal, b.details_revision AS detailsRevision'
const fromCanvas = `FROM personal_learning_canvases b JOIN personal_learning_spaces p ON p.id = b.space_id`
const canvasAccess = `b.id = ?3 AND ${ownedLearningSpace()}`

export class PersonalLearningRepository {
  private readonly actor: string
  private readonly session: Promise<string>
  private readonly db: D1Database

  constructor(c: RequestContext) {
    this.actor = c.get('actor').id
    this.session = digest(getCookie(c, SESSION_COOKIE)!)
    this.db = c.env.DB
  }

  private async args() { return [this.actor, await this.session] as const }

  async list() {
    const { results } = await this.db.prepare(`SELECT p.id, p.title FROM personal_learning_spaces p
      WHERE ${ownedLearningSpace()} ORDER BY p.created_at DESC, p.id`).bind(...await this.args()).all<PersonalSpaceSummary>()
    return results
  }

  async createSpace(id: string, title: string) {
    return this.db.prepare(`INSERT INTO personal_learning_spaces (id, user_id, title, created_at)
      SELECT ?3, ?1, ?4, ?5 WHERE ${liveAccount('?1', learningAccess('personal.use'), '?2')}
        AND (SELECT COUNT(*) FROM personal_learning_spaces WHERE user_id = ?1) < ?6
      ON CONFLICT DO NOTHING RETURNING id, title`).bind(...await this.args(), id, title, Date.now(), personalLearningLimits.spaces)
      .first<PersonalSpaceSummary>()
  }

  /** Whether the account already keeps as many notebooks as it may. */
  async atSpaceLimit() {
    const count = await this.db.prepare(`SELECT COUNT(*) AS count FROM personal_learning_spaces p WHERE ${ownedLearningSpace()}`)
      .bind(...await this.args()).first<number>('count')
    return (count ?? 0) >= personalLearningLimits.spaces
  }

  async renameSpace(id: string, title: string) {
    return this.db.prepare(`UPDATE personal_learning_spaces AS p SET title = ?4 WHERE p.id = ?3 AND ${ownedLearningSpace()}
      RETURNING id, title`).bind(...await this.args(), id, title).first<PersonalSpaceSummary>()
  }

  /** Deletes a space with its sources, canvases and sessions, and the tutor output kept for its canvases. */
  async removeSpace(id: string) {
    const args = [...await this.args(), id] as const
    const [, removed] = await this.db.batch([
      this.db.prepare(`DELETE FROM tutor_canvas_outputs WHERE user_id = ?1 AND kind = 'personal' AND canvas_id IN (
        SELECT b.id ${fromCanvas} WHERE p.id = ?3 AND ${ownedLearningSpace()})`).bind(...args),
      this.db.prepare(`DELETE FROM personal_learning_spaces AS p WHERE p.id = ?3 AND ${ownedLearningSpace()} RETURNING id`).bind(...args),
    ])
    return removed.results.length === 1
  }

  async readSpace(id: string): Promise<PersonalSpace | null> {
    const args = [...await this.args(), id] as const
    const access = `p.id = ?3 AND ${ownedLearningSpace()}`
    const [space, canvases, sources, topics, practice] = await this.db.batch([
      this.db.prepare(`SELECT p.id, p.title FROM personal_learning_spaces p WHERE ${access}`).bind(...args),
      this.db.prepare(`SELECT ${canvasFields} ${fromCanvas} WHERE ${access} ORDER BY b.created_at DESC, b.id`).bind(...args),
      this.db.prepare(`SELECT s.id, s.title, (SELECT json_group_array(json_extract(section.value, '$.locator') ORDER BY section.key)
        FROM json_each(s.sections) section) AS locators FROM personal_learning_sources s
        JOIN personal_learning_spaces p ON s.space_id = p.id WHERE ${access} ORDER BY s.title COLLATE NOCASE, s.id`).bind(...args),
      this.db.prepare(`SELECT t.topic_id AS id FROM personal_learning_topics t JOIN personal_learning_spaces p ON t.space_id = p.id
        WHERE ${access} ORDER BY t.topic_id`).bind(...args),
      this.db.prepare(`${visibleLearningSpaces} SELECT DISTINCT r.slug, r.version, r.locale, r.title FROM personal_learning_topics t
        JOIN personal_learning_spaces p ON p.id = t.space_id ${topicJoin}
        JOIN learning_lessons l ON l.space_id = v.id AND l.collection_id = v.collection_id AND l.published_revision IS NOT NULL
        JOIN catalog_releases r ON ${lessonPracticeRelease}
        WHERE ${access} AND ${visibleTopic} AND ${liveAccount('?1', learningAccess('practice.write'), '?2')}
        ORDER BY r.title COLLATE NOCASE, r.slug, r.locale`).bind(...args),
    ])
    const row = space.results[0] as PersonalSpaceSummary | undefined
    return row ? { ...row, canvases: canvases.results as PersonalCanvasSummary[],
      sources: (sources.results as { id: string; title: string; locators: string }[]).map(source => ({ ...source, locators: JSON.parse(source.locators) })),
      topicIds: (topics.results as { id: string }[]).map(topic => topic.id), practice: practice.results as PersonalSpace['practice'] } : null
  }

  async sourceVersions(spaceId: string) {
    const { results } = await this.db.prepare(`SELECT s.id, s.version, s.title FROM personal_learning_sources s JOIN personal_learning_spaces p ON p.id = s.space_id
      WHERE p.id = ?3 AND ${ownedLearningSpace()} ORDER BY s.id`).bind(...await this.args(), spaceId).all<{ id: string; version: string; title: string }>()
    return results
  }

  async references(id: string) {
    const { results } = await this.db.prepare(`${visibleLearningSpaces} ${personalTopicReferences()} ORDER BY title, materialId, sectionId`)
      .bind(...await this.args(), id).all<LessonReference & { title: string; edition: string; locator: string }>()
    return results
  }

  async linkTopic(spaceId: string, topicId: string) {
    const result = await this.db.prepare(`${visibleLearningSpace('?4')} INSERT INTO personal_learning_topics (space_id, topic_id)
      SELECT p.id, v.id FROM personal_learning_spaces p, visible_learning_spaces v
      JOIN collections topic_collection ON topic_collection.id = v.collection_id
      WHERE p.id = ?3 AND v.id = ?4 AND ${ownedLearningSpace()} AND ${visibleTopic}
        AND (SELECT COUNT(*) FROM personal_learning_topics t WHERE t.space_id = p.id) < ?5
      ON CONFLICT DO NOTHING`).bind(...await this.args(), spaceId, topicId, personalLearningLimits.topics).run()
    return result.meta.changes === 1
  }

  async unlinkTopic(spaceId: string, topicId: string) {
    const result = await this.db.prepare(`DELETE FROM personal_learning_topics WHERE space_id = ?3 AND topic_id = ?4
      AND EXISTS (SELECT 1 FROM personal_learning_spaces p WHERE p.id = ?3 AND ${ownedLearningSpace()})`)
      .bind(...await this.args(), spaceId, topicId).run()
    return result.meta.changes === 1
  }

  async addSource(spaceId: string, id: string, source: Pick<StudyMaterialInput, 'title' | 'sections'>) {
    const args = [...await this.args(), spaceId, id] as const
    const [added] = await this.db.batch([
      this.db.prepare(`INSERT INTO personal_learning_sources (id, version, space_id, title, sections)
        SELECT ?4, ?8, p.id, ?5, ?6 FROM personal_learning_spaces p WHERE p.id = ?3 AND ${ownedLearningSpace()}
          AND (SELECT COUNT(*) FROM personal_learning_sources s WHERE s.space_id = p.id) < ?7
        ON CONFLICT DO NOTHING`).bind(...args, source.title, JSON.stringify(source.sections), personalLearningLimits.materials, crypto.randomUUID()),
      this.db.prepare(`INSERT INTO personal_learning_passages (source_id, position, section_id, locator, body, terms)
        SELECT s.id, passage.key, json_extract(passage.value, '$.sectionId'), json_extract(passage.value, '$.locator'),
          json_extract(passage.value, '$.body'), json_extract(passage.value, '$.terms')
        FROM personal_learning_sources s JOIN personal_learning_spaces p ON p.id = s.space_id, json_each(?5) passage
        WHERE p.id = ?3 AND s.id = ?4 AND ${ownedLearningSpace()}
          AND NOT EXISTS (SELECT 1 FROM personal_learning_passages WHERE source_id = s.id)`)
        .bind(...args, JSON.stringify(materialPassages(source))),
    ])
    return added.meta.changes === 1
  }

  async removeSource(spaceId: string, id: string) {
    const source = await this.db.prepare(`DELETE FROM personal_learning_sources WHERE space_id = ?3 AND id = ?4
      AND EXISTS (SELECT 1 FROM personal_learning_spaces p WHERE p.id = ?3 AND ${ownedLearningSpace()}) RETURNING id`)
      .bind(...await this.args(), spaceId, id).first<{ id: string }>()
    return !!source
  }

  async source(spaceId: string, id: string): Promise<PersonalSource | null> {
    const row = await this.db.prepare(`SELECT s.id, s.title, (SELECT json_group_array(json_object('locator', json_extract(part.value, '$.locator'),
        'text', json_extract(part.value, '$.text')) ORDER BY part.key) FROM json_each(s.sections) part) AS sections
      FROM personal_learning_sources s JOIN personal_learning_spaces p ON p.id = s.space_id
      WHERE p.id = ?3 AND s.id = ?4 AND ${ownedLearningSpace()}`)
      .bind(...await this.args(), spaceId, id).first<Omit<PersonalSource, 'sections'> & { sections: string }>()
    return row && { ...row, sections: JSON.parse(row.sections) }
  }

  async citedPassage(spaceId: string, id: string, position: number, version: string) {
    return this.db.prepare(`SELECT s.title, passage.locator, passage.body FROM personal_learning_sources s
      JOIN personal_learning_spaces p ON p.id = s.space_id JOIN personal_learning_passages passage ON passage.source_id = s.id
      WHERE p.id = ?3 AND s.id = ?4 AND passage.position = ?5 AND s.version = ?6 AND ${ownedLearningSpace()}
        AND ${liveAccount('?1', learningAccess('ai.personal_explain'), '?2')}`)
      .bind(...await this.args(), spaceId, id, position, version).first<{ title: string; locator: string; body: string }>()
  }

  async createCanvas(spaceId: string, id: string, title: string) {
    return this.db.prepare(`INSERT INTO personal_learning_canvases (id, space_id, title, created_at)
      SELECT ?4, p.id, ?5, ?6 FROM personal_learning_spaces p WHERE p.id = ?3 AND ${ownedLearningSpace()}
        AND (SELECT COUNT(*) FROM personal_learning_canvases b WHERE b.space_id = p.id) < ?7
      ON CONFLICT DO NOTHING RETURNING id, title, goal, details_revision AS detailsRevision`)
      .bind(...await this.args(), spaceId, id, title, Date.now(), personalLearningLimits.canvases).first<PersonalCanvasSummary>()
  }

  async canvas(id: string) {
    const row = await this.db.prepare(`SELECT ${canvasFields}, p.id AS spaceId, p.title AS spaceTitle, b.revision, b.items
      ${fromCanvas} WHERE ${canvasAccess}`).bind(...await this.args(), id)
      .first<PersonalCanvasSummary & { spaceId: string; spaceTitle: string; revision: number; items: string }>()
    if (!row) return null
    const { items, revision, ...details } = row
    return { details, canvas: { items: JSON.parse(items) as CanvasItem[], revision } }
  }

  /** Deletes a canvas and its kept tutor output; its sessions stay in the space without an anchor. */
  async removeCanvas(id: string) {
    const args = [...await this.args(), id] as const
    const [, removed] = await this.db.batch([
      this.db.prepare(`DELETE FROM tutor_canvas_outputs WHERE user_id = ?1 AND kind = 'personal' AND canvas_id IN (
        SELECT b.id ${fromCanvas} WHERE ${canvasAccess})`).bind(...args),
      this.db.prepare(`DELETE FROM personal_learning_canvases AS b WHERE b.id = ?3 AND EXISTS (SELECT 1 FROM personal_learning_spaces p
        WHERE p.id = b.space_id AND ${ownedLearningSpace()}) RETURNING id`).bind(...args),
    ])
    return removed.results.length === 1
  }

  async saveDetails(id: string, revision: number, title: string, goal: string) {
    return this.db.prepare(`UPDATE personal_learning_canvases AS b SET title = ?5, goal = ?6, details_revision = details_revision + 1
      WHERE b.id = ?3 AND details_revision = ?4 AND EXISTS (SELECT 1 FROM personal_learning_spaces p
        WHERE p.id = b.space_id AND ${ownedLearningSpace()}) RETURNING id, title, goal, details_revision AS detailsRevision`)
      .bind(...await this.args(), id, revision, title, goal).first<PersonalCanvasSummary>()
  }

  async saveCanvas(id: string, revision: number, items: CanvasItem[]): Promise<LearningCanvas | null> {
    const row = await this.db.prepare(`UPDATE personal_learning_canvases AS b SET items = ?5, revision = revision + 1
      WHERE b.id = ?3 AND revision = ?4 AND EXISTS (SELECT 1 FROM personal_learning_spaces p
        WHERE p.id = b.space_id AND ${ownedLearningSpace()}) RETURNING revision`)
      .bind(...await this.args(), id, revision, JSON.stringify(items)).first<{ revision: number }>()
    return row ? { ...row, items } : null
  }

}
