import { env } from 'cloudflare:workers'
import { newId, searchLimits, type MaterialPassage } from '@testready/shared'
import { describe, expect, it } from 'vitest'
import { Materials } from '../src/catalog/materials/materials'
import { organizationTerm } from '../src/catalog/materials/material-text'
import { expectStatus, json } from './helpers/api'
import { citedMaterial } from './helpers/authoring'
import { sql } from './helpers/fixtures'
import { saveMaterial } from './helpers/materials'
import { organization, sessionDigestOf, type TestMember, type TestOrganization } from './helpers/organizations'

/** The texts a search answers `who` with, best first. */
const search = async (org: TestOrganization, who: TestMember, question: string, filter = '') =>
  (await json(await org.call(who, `/material-passages?question=${encodeURIComponent(question)}${filter}`)) as { passages: MaterialPassage[] }).passages.map(({ text }) => text)

describe('a search of the study materials', () => {
  it('finds passages by their words, best first, in the courses asked for', async () => {
    const org = await organization()
    const [circuits, optics] = [await org.collection('Circuits'), await org.collection('Optics')]
    for (const course of [circuits, optics]) await org.open(course)
    await citedMaterial(org, circuits, 'A resistor limits current. A resistor turns it into heat.', 'Charge gathers on a capacitor; no resistor is needed for that, only two plates and something between them.')
    await citedMaterial(org, optics, 'A lens bends light, unlike any resistor in any circuit that anyone has ever built.')
    await citedMaterial(org, circuits, '欧姆定律说明电压与电流的关系。')
    const learner = await org.member('learner', 'learner')
    const all = await search(org, learner, 'What does a resistor do?')
    expect(all).toHaveLength(3)
    expect(all[0]).toMatch(/^A resistor limits/)
    expect(await search(org, learner, 'resistor', `&course=${optics}`)).toEqual([expect.stringMatching(/^A lens/)])
    expect(await search(org, learner, '欧姆定律')).toEqual([expect.stringMatching(/^欧姆/)])
    // Nothing is found by common words alone, by what is nowhere, or by what a query would mean to the index.
    for (const question of ['the and of', 'transformer', '" OR *', 'NEAR(']) expect(await search(org, learner, question)).toEqual([])
    expect((await org.call(learner, '/material-passages')).status).toBe(400)
    expect((await org.call(learner, `/material-passages?question=${'a'.repeat(searchLimits.materialQueryChars + 1)}`)).status).toBe(400)
  })

  it('never answers from what is closed to the person, a draft, or another organization', async () => {
    const [org, other] = [await organization(), await organization()]
    const [open, paid, shut] = [await org.collection('Open'), await org.collection('Paid'), await org.collection('Not yet open')]
    for (const course of [open, paid]) await org.open(course)
    await citedMaterial(org, open, 'Ohm in the open course.')
    const [taste] = await citedMaterial(org, paid, 'Ohm as a taste of the paid course.')
    const [handout] = await citedMaterial(org, open, 'Ohm for the evening class.')
    await citedMaterial(org, paid, 'Ohm in the paid course.')
    await citedMaterial(org, shut, 'Ohm in a course not yet open.')
    await expectStatus(saveMaterial(org, org.owner, newId(), { collectionId: open, title: 'Draft', edition: '', sourceUrl: '', practiceSetIds: [], file: null,
      sections: [{ id: newId(), locator: '', text: 'Ohm in a draft.', format: 'plain' }] }, null), 200)
    const elsewhere = await other.collection()
    await other.open(elsewhere)
    await citedMaterial(other, elsewhere, 'Ohm in another organization.')
    await org.opening(paid, 'given')
    await org.opening(taste!.materialId, 'free')
    await org.opening(handout!.materialId, 'given')

    const [everyone, buyer, evening, nobody] = [await org.member('everyone', 'learner'), await org.member('buyer'), await org.member('evening', 'learner'), await org.member('nobody')]
    await org.give(buyer.id, 'learner', paid)
    const group = await org.group('Evening', evening.id)
    await org.give(group, 'learner', handout!.materialId)
    const found = async (who: TestMember) => (await search(org, who, 'Ohm')).sort()
    expect(await found(everyone)).toEqual(['Ohm as a taste of the paid course.', 'Ohm in the open course.'])
    expect(await found(buyer)).toEqual(['Ohm as a taste of the paid course.', 'Ohm in the paid course.'])
    expect(await found(evening)).toEqual(['Ohm as a taste of the paid course.', 'Ohm for the evening class.', 'Ohm in the open course.'])
    expect(await found(nobody)).toEqual([])
    expect((await other.call(everyone, '/material-passages?question=Ohm')).status).toBe(404)

    // It answers from what is published now.
    const id = taste!.materialId
    await expectStatus(saveMaterial(org, org.owner, id, { collectionId: paid, title: 'Reference', edition: '', sourceUrl: '', practiceSetIds: [], file: null,
      sections: [{ id: newId(), locator: '', text: 'Ohm, rewritten.', format: 'plain' }] }, 0), 200)
    expect(await found(everyone)).toEqual(['Ohm as a taste of the paid course.', 'Ohm in the open course.'])
    await expectStatus(org.call(org.owner, `/materials/${id}/publication`, 'PUT', { revision: 1 }), 200)
    expect(await found(everyone)).toEqual(['Ohm in the open course.', 'Ohm, rewritten.'])
  })

  it('answers a few passages of a long source', async () => {
    const org = await organization()
    const course = await org.collection()
    await org.open(course)
    await citedMaterial(org, course, ...Array.from({ length: 30 }, (_, index) => `Rule ${index + 1} about grounding.`))
    expect(await search(org, await org.member('learner', 'learner'), 'grounding')).toHaveLength(searchLimits.materialPassages)
  })
  it('reads what it finds, not every material again for each match', async () => {
    const org = await organization()
    const course = await org.collection()
    await org.open(course)
    // Written directly: every passage of every material has the word.
    const [materials, passages] = [100, 20]
    const made = JSON.stringify(Array.from({ length: materials }, () => newId()))
    const each = `WITH RECURSIVE place(n) AS (SELECT 0 UNION ALL SELECT n + 1 FROM place WHERE n < ${passages - 1})`
    await sql("INSERT INTO resources (organization_id, id, kind, parent_id) SELECT ?, value, 'material', ? FROM json_each(?)", org.id, course, made)
    await sql(`INSERT INTO materials (organization_id, id, collection_id, revision, draft, published_revision, publication)
      SELECT ?, value, ?, 0, '{"title":"Guide","edition":""}', 0, '{"title":"Guide","edition":""}' FROM json_each(?)`, org.id, course, made)
    await sql(`${each} INSERT INTO material_sections (organization_id, material_id, revision, position, id, locator, text, format) SELECT ?, value, 0, n, 'section ' || n, '', 'Ohm', 'plain' FROM json_each(?), place`, org.id, made)
    await sql(`${each} INSERT INTO material_passages (organization_id, material_id, revision, position, section_id, locator, body, heading, words)
      SELECT ?, value, 0, n, 'section ' || n, '', 'Ohm', ?, 'ohm' FROM json_each(?), place`, org.id, organizationTerm(org.id), made)

    let read = 0
    const prepare = (query: string) => ({ bind: (...values: unknown[]) => {
      const all = async () => {
        const results = await env.DB.prepare(query).bind(...values).all()
        read += results.meta.rows_read
        return results
      }
      return { all, first: async (column: string) => (await all()).results[0]?.[column] }
    } })
    const learner = await org.member('learner', 'learner')
    const found = await new Materials({ db: { prepare } as unknown as D1Database, organization: org.id, session: await sessionDigestOf(learner) }).search('Ohm')
    expect(found).toHaveLength(searchLimits.materialPassages)
    // A few rows for each match, and a few for each material.
    expect(read).toBeLessThan(4 * materials * passages + 15 * materials)
  })
})
