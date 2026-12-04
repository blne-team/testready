import { env } from 'cloudflare:workers'
import { describe, expect, it } from 'vitest'
import { tutorSkillLimits } from '@testready/shared'
import { useModelProvider } from './helpers/ai'
import { call, expectStatus, json, manage } from './helpers/api'
import { systemPrompt, userInput } from './helpers/completion'
import { command, mixedQuestions, owner, publishedPractice, signedIn, sql, startAttempt } from './helpers/fixtures'
import { modelProvider } from './helpers/model-provider'
import { askSearchTutor, explainPractice, scriptTool } from './helpers/tutor'

const searching = ['search.view', 'search.explain']
const draft = {
  name: 'worked-example',
  description: 'The learner asks to see a problem solved step by step.',
  instructions: 'Solve a similar problem one step at a time, then ask the learner to solve the original.',
  enabled: true,
  revision: null as number | null,
}
const skills = (cookie: string) => manage(cookie, '/ai/skills')
const save = (cookie: string, id: string, body: object) => manage(cookie, `/ai/skills/${id}`, 'PUT', body)
type ListedSkill = Record<string, unknown> & { id: string; name: string; revision: number }
const named = (list: ListedSkill[], name: string) => list.find(skill => skill.name === name)!

async function staffAccounts() {
  const staff = await owner()
  const reader = await signedIn('skill-reader', { role: 'manager', management: ['ai.config.read'] })
  const editor = await signedIn('skill-editor', { role: 'manager', management: ['ai.config.read', 'ai.config.write'] })
  const learner = await signedIn('alice', { permissions: searching })
  return { staff, reader, editor, learner }
}

describe('tutor skills', () => {
  it('are read with AI configuration access and changed only by its editors, revision-guarded and audited', async () => {
    const { staff, reader, editor, learner } = await staffAccounts()
    expect((await skills(learner.cookie)).status).toBe(403)
    const seeded = (await json(await skills(reader.cookie))).skills
    expect(seeded.map((skill: { name: string; enabled: boolean; revision: number }) => [skill.name, skill.enabled, skill.revision]))
      .toEqual([['key-concepts', true, 0], ['self-check', true, 0], ['study-guide', true, 0]])
    expect(named(seeded, 'self-check').instructions).toMatch(/one round at a time[^]*without the answers[^]*mark each answer/)

    const id = crypto.randomUUID()
    expect((await save(reader.cookie, id, draft)).status).toBe(403)
    expect((await save(learner.cookie, id, draft)).status).toBe(403)
    const created = named((await json(await save(editor.cookie, id, draft))).skills, 'worked-example')
    expect(created).toMatchObject({ id, ...draft, revision: 0, uses: 0, reports: 0 })
    expect((await save(editor.cookie, id, draft)).status).toBe(409)

    const changes = await Promise.all([
      save(editor.cookie, id, { ...draft, revision: 0, description: 'First change.' }),
      save(staff.cookie, id, { ...draft, revision: 0, description: 'Second change.' }),
    ])
    expect(changes.map(response => response.status).sort()).toEqual([200, 409])
    expect(await json(await save(editor.cookie, crypto.randomUUID(), draft), 409)).toEqual({ error: 'tutor_skill_name_taken' })

    const audit = (await json(await manage(staff.cookie, '/audit'))).events
      .filter((event: { action: string; targetId: string }) => event.action === 'ai.tutor_skill_saved' && event.targetId === id)
    expect(audit).toHaveLength(2)
    expect(JSON.parse(audit[0].detail)).toEqual({ name: 'worked-example', enabled: true })
  })

  it('reject names, descriptions and instructions outside the limits, and more enabled skills than allowed', async () => {
    const { editor } = await staffAccounts()
    const other = { ...draft, name: 'another-skill' }
    for (const invalid of [
      { name: 'Worked Example' }, { name: '-starts-with-hyphen' }, { name: 'x'.repeat(41) }, { description: ' ' },
      { description: 'x'.repeat(tutorSkillLimits.description + 1) }, { instructions: 'x'.repeat(tutorSkillLimits.instructions + 1) },
      { enabled: 'yes' }, { revision: -1 },
    ]) expect((await save(editor.cookie, crypto.randomUUID(), { ...other, ...invalid })).status, JSON.stringify(invalid).slice(0, 60)).toBe(400)

    const enabled = await env.DB.prepare('SELECT COUNT(*) AS count FROM tutor_skills WHERE enabled = 1').first<number>('count')
    for (let index = enabled!; index < tutorSkillLimits.enabled; index++) {
      await sql(`INSERT INTO tutor_skills (id, name, description, instructions, enabled, revision, updated_at)
        VALUES (?, ?, 'When to use it.', 'What to do.', 1, 0, 0)`, crypto.randomUUID(), `extra-skill-${index}`)
    }
    expect(await json(await save(editor.cookie, crypto.randomUUID(), other), 409)).toEqual({ error: 'tutor_skill_limit' })
    const disabled = crypto.randomUUID()
    await json(await save(editor.cookie, disabled, { ...other, enabled: false }))
    expect(await json(await save(editor.cookie, disabled, { ...other, enabled: true, revision: 0 }), 409)).toEqual({ error: 'tutor_skill_limit' })
  })

  it('offer only enabled skills to the tutor, count their use and reported replies, and can be tried', async () => {
    const { staff, reader, editor, learner } = await staffAccounts()
    await useModelProvider(staff.cookie)
    const seeded = (await json(await skills(reader.cookie))).skills
    const studyGuide = named(seeded, 'study-guide')
    await json(await save(editor.cookie, studyGuide.id, { ...studyGuide, enabled: false, revision: 0 }))

    scriptTool(request => userInput(request).question === 'Quiz me on series circuits', 'use_skill', { name: 'self-check' },
      result => ({ content: result.instructions.includes('one round at a time') ? 'Question 1: what flows?' : 'Missing instructions.' }))
    expect((await askSearchTutor(learner.cookie, { query: 'Quiz me on series circuits', locale: 'en' })).explanation).toBe('Question 1: what flows?')
    const offered = modelProvider.calls.find(entry => entry.body?.tools)!.body!
    expect(systemPrompt(offered)).toMatch(/- self-check: /)
    expect(systemPrompt(offered)).not.toMatch(/study-guide/)
    expect(JSON.stringify(offered.tools)).not.toMatch(/study-guide/)

    // A Practice Tutor reply that used the skill and that the learner reported counts against it.
    const practice = await publishedPractice(staff.cookie, await mixedQuestions(staff.cookie))
    const student = await signedIn('student', { permissions: ['practice.view', 'practice.submit', 'practice.explain'] })
    const { path } = await startAttempt(student.cookie, { slug: practice.resource, version: 1, locale: 'en' })
    const questionId = practice.questions[0]!.id
    await json(await command(student.cookie, path, 0, { type: 'answer', questionId, option: 'B' }))
    scriptTool(request => systemPrompt(request).includes('practice question') && !!userInput(request).stem, 'use_skill', { name: 'self-check' },
      () => ({ content: 'Try these questions.' }))
    const reply = await json(await explainPractice(student.cookie, path, questionId))
    await expectStatus(call(`${path}/explain/report`, { cookie: student.cookie, method: 'POST', body: { questionId, locale: 'en', turnId: reply.turnId, share: true } }), 204)

    const counted = (await json(await skills(reader.cookie))).skills
    expect(named(counted, 'self-check')).toMatchObject({ uses: 2, reports: 1 })
    expect(named(counted, 'key-concepts')).toMatchObject({ uses: 0, reports: 0 })
    await sql("UPDATE tutor_runs SET started_at = started_at - ? WHERE user_id = ?", (tutorSkillLimits.usageDays + 1) * 86_400_000, learner.id)
    expect(named((await json(await skills(reader.cookie))).skills, 'self-check')).toMatchObject({ uses: 1 })

    const trial = { ...draft, question: 'Show me how to find the total resistance.', locale: 'en' }
    expect((await manage(reader.cookie, '/ai/skills/trial', 'POST', trial)).status).toBe(403)
    const calls = modelProvider.calls.length
    expect(await json(await manage(editor.cookie, '/ai/skills/trial', 'POST', trial))).toEqual({ explanation: 'Explanation from the configured provider.' })
    const tried = modelProvider.lastChat().body
    expect(systemPrompt(tried)).toMatch(/<skill name="worked-example">[^]*Solve a similar problem/)
    expect(modelProvider.calls).toHaveLength(calls + 1)
    expect(await env.DB.prepare("SELECT COUNT(*) AS count FROM tutor_runs WHERE user_id = ?").bind(editor.id).first<number>('count')).toBe(0)
  })
})
