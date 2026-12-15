import { applyD1Migrations } from 'cloudflare:test'
import { env } from 'cloudflare:workers'
import { describe, expect, it } from 'vitest'
import { coursePack } from './fixtures/course-pack/index.ts'
import exportedLearning from './fixtures/course-pack/learning.json'
import { item, lessonDocument } from '@testready/shared'
import { learningPack, packReleases } from '../scripts/catalog/learning-pack.ts'

describe('a course pack loaded by catalog-sql.mjs', () => {
  it('loads the collection, its practice sets, materials and exams, and every row of its learning', async () => {
    const db = env.COURSE_DB
    await applyD1Migrations(db, env.COURSE_MIGRATIONS)
    const { collection } = coursePack
    const rows = async <T>(query: string, ...args: unknown[]) => (await db.prepare(query).bind(...args).all<T>()).results
    expect(await rows('SELECT id, title, published_at IS NOT NULL AS published FROM collections')).toEqual([{ ...collection, published: 1 }])

    expect(await rows(`SELECT r.slug, r.version, r.title, (SELECT json_group_array(q.id ORDER BY q.position) FROM catalog_questions q WHERE q.release_id = r.id) AS questions,
      (SELECT json_group_array(json(k.item) ORDER BY q.position) FROM catalog_answer_keys k JOIN catalog_questions q ON (q.release_id, q.id) = (k.release_id, k.question_id)
        WHERE k.release_id = r.id) AS answers,
      (SELECT COUNT(*) FROM practice_set_drafts d JOIN practice_set_questions q ON q.practice_set_id = d.id WHERE d.id = r.slug AND d.published_revision = d.revision) AS drafted
      FROM catalog_releases r WHERE r.collection_id = ? ORDER BY r.slug`, collection.id))
      .toEqual(coursePack.practiceSets.map(set => ({
        slug: set.slug, version: packReleases.setVersion, title: set.title, drafted: set.questions.length,
        questions: JSON.stringify(set.questions.map(question => question.id)), answers: JSON.stringify(set.questions.map(question => item.parse(question.item))),
      })))

    const materials = await rows<{ id: string; revision: number; publication: string; passages: number }>(`SELECT m.id, m.published_revision AS revision, m.publication,
      (SELECT COUNT(*) FROM material_passages p WHERE (p.material_id, p.revision) = (m.id, m.published_revision)) AS passages
      FROM materials m WHERE m.collection_id = ? ORDER BY m.id`, collection.id)
    const sections = async (id: string) => (await rows<{ id: string; locator: string; text: string; format: string }>(`SELECT id, locator, text, format FROM material_sections
      WHERE material_id = ? AND revision = ? ORDER BY position`, id, packReleases.materialRevision))
    expect(await Promise.all(materials.map(async ({ id, revision, publication }) => ({ id, revision, ...JSON.parse(publication), sections: await sections(id) }))))
      .toEqual(coursePack.materials.map(material => ({ ...material, revision: packReleases.materialRevision, file: null })))
    for (const material of materials) expect(material.passages, material.id).toBeGreaterThan(0)

    const exams = await rows<{ id: string; publication: string }>('SELECT id, publication FROM collection_exams WHERE collection_id = ? ORDER BY id', collection.id)
    expect(exams.map(({ id, publication }) => ({ id, ...JSON.parse(publication) }))).toEqual(coursePack.exams)

    // Each row of the learning loads as the site stored it: JSON columns as JSON, the others as written, and a lecture's
    // lesson whole again from its header and its page rows in that copy.
    const pages = async (lecture: string, copy: string) =>
      (await rows<{ page: string }>('SELECT page FROM lecture_pages WHERE lecture_id = ? AND copy = ? ORDER BY position', lecture, copy)).map(row => JSON.parse(row.page))
    const pack = exportedLearning as Record<typeof learningPack[number]['key'], Record<string, unknown>[]>
    for (const { key, table, json } of learningPack) {
      expect(pack[key], table).not.toHaveLength(0)
      const loaded = await Promise.all((await rows<Record<string, unknown>>(`SELECT * FROM ${table}`)).map(async ({ write_token: _token, ...row }) => Object.fromEntries(
        await Promise.all(Object.entries(row).map(async ([column, value]) => {
          if (typeof value !== 'string' || !(json as readonly string[]).includes(column)) return [column, value]
          const field = JSON.parse(value) as { lesson?: object | null }
          return [column, table === 'learning_lectures' && field.lesson ? { ...field, lesson: { ...field.lesson, pages: await pages(row.id as string, column) } } : field]
        })))))
      expect(loaded, table).toEqual(pack[key])
    }

    // The learning teaches three sample lessons, each a valid lesson.
    const lectures = await rows<{ id: string; title: string; header: string }>(`SELECT id, json_extract(publication, '$.title') AS title,
      json_extract(publication, '$.lesson') AS header FROM learning_lectures ORDER BY json_extract(publication, '$.position')`)
    expect(lectures).toHaveLength(3)
    for (const lecture of lectures) {
      const lesson = { ...JSON.parse(lecture.header), pages: await pages(lecture.id, 'publication') }
      expect(lessonDocument.safeParse(lesson).error, lecture.title).toBeUndefined()
    }
  })
})
