import { applyD1Migrations } from 'cloudflare:test'
import { env } from 'cloudflare:workers'
import { describe, expect, it } from 'vitest'
import { coursePack } from './fixtures/course-pack/index.ts'
import exportedLearning from './fixtures/course-pack/learning.json'
import { learningPack, packReleases } from '../scripts/catalog/learning-pack.ts'

describe('a course pack loaded by catalog-sql.mjs', () => {
  it('loads the collection, its practice sets, materials and exams, and every row of its learning', async () => {
    const db = env.COURSE_DB
    await applyD1Migrations(db, env.COURSE_MIGRATIONS)
    const { collection } = coursePack
    const rows = async <T>(query: string, ...args: unknown[]) => (await db.prepare(query).bind(...args).all<T>()).results
    expect(await rows('SELECT id, title, published_at IS NOT NULL AS published FROM collections')).toEqual([{ ...collection, published: 1 }])

    expect(await rows(`SELECT r.slug, r.version, r.title, (SELECT json_group_array(q.id ORDER BY q.position) FROM catalog_questions q WHERE q.release_id = r.id) AS questions,
      (SELECT json_group_array(k.answer ORDER BY q.position) FROM catalog_answer_keys k JOIN catalog_questions q ON (q.release_id, q.id) = (k.release_id, k.question_id)
        WHERE k.release_id = r.id) AS answers,
      (SELECT json_array_length(d.questions) FROM resource_drafts d WHERE d.id = r.slug AND d.published_revision = d.revision) AS drafted
      FROM catalog_releases r WHERE r.collection_id = ? ORDER BY r.slug`, collection.id))
      .toEqual(coursePack.practiceSets.map(set => ({
        slug: set.slug, version: packReleases.setVersion, title: set.title, drafted: set.questions.length,
        questions: JSON.stringify(set.questions.map(question => question.id)), answers: JSON.stringify(set.questions.map(question => question.answer)),
      })))

    const materials = await rows<{ id: string; revision: number; publication: string; passages: number }>(`SELECT m.id, m.published_revision AS revision, m.publication,
      (SELECT COUNT(*) FROM study_material_passages p WHERE (p.material_id, p.revision) = (m.id, m.published_revision)) AS passages
      FROM study_materials m WHERE m.collection_id = ? ORDER BY m.id`, collection.id)
    expect(materials.map(({ id, revision, publication }) => ({ id, revision, ...JSON.parse(publication) })))
      .toEqual(coursePack.materials.map(material => ({ ...material, revision: packReleases.materialRevision, document: null })))
    for (const material of materials) expect(material.passages, material.id).toBeGreaterThan(0)

    const exams = await rows<{ id: string; publication: string }>('SELECT id, publication FROM collection_exams WHERE collection_id = ? ORDER BY id', collection.id)
    expect(exams.map(({ id, publication }) => ({ id, ...JSON.parse(publication) }))).toEqual(coursePack.exams)

    // Each row of the learning loads as the site stored it: JSON columns as JSON, the others as written.
    const pack = exportedLearning as Record<typeof learningPack[number]['key'], Record<string, unknown>[]>
    for (const { key, table, json } of learningPack) {
      expect(pack[key], table).not.toHaveLength(0)
      const loaded = (await rows<Record<string, unknown>>(`SELECT * FROM ${table}`)).map(({ write_token: _token, ...row }) => Object.fromEntries(Object.entries(row)
        .map(([column, value]) => [column, typeof value === 'string' && (json as readonly string[]).includes(column) ? JSON.parse(value) : value])))
      expect(loaded, table).toEqual(pack[key])
    }
  })
})
