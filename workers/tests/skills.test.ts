import { newId, tutorSkillLimits, type TutorSkill } from '@testready/shared'
import { describe, expect, it } from 'vitest'
import { expectStatus, json } from './helpers/api'
import { organization, type TestMember, type TestOrganization } from './helpers/organizations'

const markdown = (name: string, { description = 'When they ask how.', instructions = 'Ask back first.' } = {}) => `---\nname: ${JSON.stringify(name)}\ndescription: ${JSON.stringify(description)}\n---\n\n${instructions}`
const teaching = (org: TestOrganization, who: TestMember) => {
  const save = (id: string, body: object) => org.call(who, `/ai/skills/${id}`, 'PUT', { enabled: true, revision: null, ...body })
  return { save, saved: async (id: string, body: object): Promise<TutorSkill> => json(await save(id, body)), list: async (): Promise<TutorSkill[]> => (await json(await org.call(who, '/ai/skills'))).items, remove: (id: string, revision: number) => org.call(who, `/ai/skills/${id}?revision=${revision}`, 'DELETE') }
}

describe('ways of teaching', () => {
  it('are kept by who sets the AI up, at the revision they read, and by nobody else', async () => {
    const org = await organization()
    const [owner, id] = [teaching(org, org.owner), newId()]
    expect(await owner.saved(id, { markdown: markdown('worked-example') })).toMatchObject({ id, name: 'worked-example', description: 'When they ask how.', enabled: true, revision: 0 })
    expect(await owner.saved(id, { markdown: markdown('worked-example'), enabled: false, revision: 0 })).toMatchObject({ enabled: false, revision: 1 })
    expect(await json(await owner.save(id, { markdown: markdown('late'), revision: 0 }), 409)).toMatchObject({ error: 'management_conflict', current: { revision: 1 } })
    expect(await json(await owner.save(newId(), { markdown: markdown('worked-example') }), 409)).toEqual({ error: 'tutor_skill_name_taken' })
    const learner = teaching(org, await org.member('alice', 'learner'))
    expect((await learner.save(newId(), { markdown: markdown('mine') })).status).toBe(403)
    expect((await org.call(await org.member('bob', 'learner'), '/ai/skills')).status).toBe(403)
    // Another organization has its own, and one of the same name.
    const other = await organization()
    expect(await teaching(other, other.owner).list()).toEqual([])
    await teaching(other, other.owner).saved(newId(), { markdown: markdown('worked-example') })
    expect((await owner.remove(id, 0)).status).toBe(409)
    await expectStatus(owner.remove(id, 1), 204)
    expect(await owner.list()).toEqual([])
    expect((await org.audited()).filter(entry => entry.action.startsWith('ai.skill')).map(entry => entry.action)).toEqual(['ai.skill_saved', 'ai.skill_saved', 'ai.skill_deleted'])
  })

  it('are a file with a name, a use and instructions, and only so many at once', async () => {
    const org = await organization()
    const owner = teaching(org, org.owner)
    for (const wrong of ['', 'No heading', markdown('Not A Name'), markdown('fine', { description: '' }), markdown('fine', { instructions: 'x'.repeat(tutorSkillLimits.instructions + 1) })]) expect((await owner.save(newId(), { markdown: wrong })).status).toBe(400)
    for (let index = 0; index < tutorSkillLimits.enabled; index++) await owner.saved(newId(), { markdown: markdown(`way-${'abcdefghijklmnop'[index]}`) })
    expect(await json(await owner.save(newId(), { markdown: markdown('one-more') }), 409)).toEqual({ error: 'tutor_skill_limit' })
    expect(await owner.saved(newId(), { markdown: markdown('one-more'), enabled: false })).toMatchObject({ enabled: false })
  })
})
