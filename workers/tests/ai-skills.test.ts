import { env } from 'cloudflare:workers'
import { describe, expect, it } from 'vitest'
import { aiUsageLimits, newId, tutorSkillLimits, dayMs } from '@testready/shared'
import { useModelProvider } from './helpers/ai'
import { call, expectStatus, json, manage } from './helpers/api'
import { usageDay } from '../src/ai/learner-model'
import { skillMarkdownField } from '../src/tutor/skills'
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
/** The skills `schema.sql` seeds, in the order they are listed. */
const seededSkills = ['check-my-working', 'find-the-rule', 'key-concepts', 'self-check', 'teach-it-back', 'work-through-mistakes', 'worked-solution']
function markdown({ name, description, instructions }: { name: string; description: string; instructions: string }) {
  return `---\nname: ${JSON.stringify(name)}\ndescription: ${JSON.stringify(description)}\n---\n\n${instructions}`
}
function save(cookie: string, id: string, body: { enabled?: unknown; revision?: unknown; markdown?: string; name?: string; description?: string; instructions?: string }) {
  return manage(cookie, `/ai/skills/${id}`, 'PUT', {
    markdown: body.markdown ?? markdown({ ...draft, ...body }), enabled: body.enabled, revision: body.revision,
  })
}
type ListedSkill = Record<string, unknown> & { id: string; name: string; revision: number; markdown: string }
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
      .toEqual(seededSkills.map(name => [name, true, 0]))
    expect(named(seeded, 'self-check').markdown).toMatch(/one question at a time[^]*without its answer[^]*right and why/)
    expect(named(seeded, 'work-through-mistakes').markdown).toMatch(/quizAnswers[^]*mistakeBoard[^]*fresh case[^]*Retried correctly on a new case/)
    expect(named(seeded, 'check-my-working').markdown).toMatch(/first wrong step[^]*Do not give the corrected value/)

    const id = newId()
    expect((await save(reader.cookie, id, draft)).status).toBe(403)
    expect((await save(learner.cookie, id, draft)).status).toBe(403)
    const created = named((await json(await save(editor.cookie, id, draft))).skills, 'worked-example')
    expect(created).toMatchObject({ id, name: draft.name, description: draft.description, markdown: markdown(draft), revision: 0, uses: 0, reports: 0 })
    const stored = await env.DB.prepare('SELECT markdown FROM tutor_skills WHERE id = ?').bind(id).first('markdown')
    expect(stored).toBe(created.markdown)
    expect((await save(editor.cookie, id, draft)).status).toBe(409)

    const changes = await Promise.all([
      save(editor.cookie, id, { ...draft, revision: 0, description: 'First change.' }),
      save(staff.cookie, id, { ...draft, revision: 0, description: 'Second change.' }),
    ])
    expect(changes.map(response => response.status).sort()).toEqual([200, 409])
    expect(await json(await save(editor.cookie, newId(), draft), 409)).toEqual({ error: 'tutor_skill_name_taken' })

    const audit = (await json(await manage(staff.cookie, '/audit'))).events
      .filter((event: { action: string; targetId: string }) => event.action === 'ai.tutor_skill_saved' && event.targetId === id)
    expect(audit).toHaveLength(2)
    expect(audit[0].detail).toEqual({ name: 'worked-example', enabled: true })
  })

  it('seed skills that parse within the limits and are listed with their descriptions', async () => {
    const { reader } = await staffAccounts()
    const { results } = await env.DB.prepare('SELECT id, name, markdown FROM tutor_skills ORDER BY name').all<{ id: string; name: string; markdown: string }>()
    expect(results.map(row => row.name)).toEqual(seededSkills)
    const listed = (await json(await skills(reader.cookie))).skills as ListedSkill[]
    for (const row of results) {
      const parsed = skillMarkdownField.safeParse(row.markdown)
      expect(parsed.success, row.name).toBe(true)
      expect(parsed.data).toMatchObject({ name: row.name })
      expect(row.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
      expect(named(listed, row.name)).toMatchObject({ id: row.id, description: parsed.data!.description, markdown: row.markdown })
    }
  })

  it('round-trips an imported SKILL.md and accepts a new file for the same skill', async () => {
    const { editor } = await staffAccounts()
    const id = newId()
    const imported = '---\r\nname: worked-example\r\ndescription: >\r\n  Teach with a worked example.\r\n---\r\n\r\n# Example\r\n\r\nWork through the steps.\r\n'
    const created = named((await json(await save(editor.cookie, id, { markdown: imported, enabled: true, revision: null }))).skills, 'worked-example')
    expect(created.markdown).toBe(imported)
    const exported = named((await json(await skills(editor.cookie))).skills, 'worked-example').markdown
    expect(exported).toBe(imported)
    const updatedFile = exported.replace('Work through the steps.', 'Check the answer.')
    const updated = named((await json(await save(editor.cookie, id, { markdown: updatedFile, enabled: true, revision: 0 }))).skills, 'worked-example')
    expect(updated).toMatchObject({ id, revision: 1, markdown: updatedFile })
  })

  it('reject names, descriptions and instructions outside the limits, and more enabled skills than allowed', async () => {
    const { editor } = await staffAccounts()
    const other = { ...draft, name: 'another-skill' }
    for (const invalid of [
      { name: 'Worked Example' }, { name: '-starts-with-hyphen' }, { name: 'x'.repeat(41) }, { description: ' ' },
      { description: 'x'.repeat(tutorSkillLimits.description + 1) }, { instructions: 'x'.repeat(tutorSkillLimits.instructions + 1) },
      { enabled: 'yes' }, { revision: -1 },
    ]) expect((await save(editor.cookie, newId(), { ...other, ...invalid })).status, JSON.stringify(invalid).slice(0, 60)).toBe(400)

    const enabled = await env.DB.prepare('SELECT COUNT(*) AS count FROM tutor_skills WHERE enabled = 1').first<number>('count')
    for (let index = enabled!; index < tutorSkillLimits.enabled; index++) {
      const name = `extra-skill-${index}`
      await sql('INSERT INTO tutor_skills (id, name, markdown, enabled, revision, updated_at) VALUES (?, ?, ?, 1, 0, 0)',
        newId(), name, markdown({ ...draft, name }))
    }
    expect(await json(await save(editor.cookie, newId(), other), 409)).toEqual({ error: 'tutor_skill_limit' })
    const disabled = newId()
    await json(await save(editor.cookie, disabled, { ...other, enabled: false }))
    expect(await json(await save(editor.cookie, disabled, { ...other, enabled: true, revision: 0 }), 409)).toEqual({ error: 'tutor_skill_limit' })
  })

  it('offers enabled skills and keeps use and report counts with the skill through a rename', async () => {
    const { staff, reader, editor, learner } = await staffAccounts()
    await useModelProvider(staff.cookie)
    const seeded = (await json(await skills(reader.cookie))).skills
    const teachBack = named(seeded, 'teach-it-back')
    await json(await save(editor.cookie, teachBack.id, { ...teachBack, enabled: false, revision: 0 }))

    scriptTool(request => userInput(request).question === 'Quiz me on series circuits', 'use_skill', { name: 'self-check' },
      result => ({ content: result.instructions.includes('one question at a time') ? 'Question 1: what flows?' : 'Missing instructions.' }))
    expect((await askSearchTutor(learner.cookie, { query: 'Quiz me on series circuits', locale: 'en' })).explanation).toBe('Question 1: what flows?')
    const offered = modelProvider.calls.find(entry => entry.body?.tools?.some(tool => tool.function.name === 'use_skill'))!.body!
    expect(systemPrompt(offered)).toMatch(/- self-check: /)
    expect(systemPrompt(offered)).not.toMatch(/teach-it-back/)
    expect(JSON.stringify(offered.tools)).not.toMatch(/teach-it-back/)

    // A Practice Tutor reply that used the skill and that the learner reported counts against it.
    const practice = await publishedPractice(staff.cookie, await mixedQuestions(staff.cookie))
    const student = await signedIn('student', { permissions: ['practice.view', 'practice.submit', 'practice.explain'] })
    const { path } = await startAttempt(student.cookie, { slug: practice.resource, version: 1 })
    const questionId = practice.questions[0]!.id
    await json(await command(student.cookie, path, 0, { type: 'answer', questionId, option: 'B' }))
    scriptTool(request => systemPrompt(request).includes('practice question') && !!userInput(request).stem, 'use_skill', { name: 'self-check' },
      () => ({ content: 'Try these questions.' }))
    const reply = await json(await explainPractice(student.cookie, path, questionId))
    await expectStatus(call(`${path}/explain/report`, { cookie: student.cookie, method: 'POST', body: { questionId, turnId: reply.turnId, share: true } }), 204)

    const counted = (await json(await skills(reader.cookie))).skills
    const selfCheck = named(counted, 'self-check')
    expect(selfCheck).toMatchObject({ uses: 2, reports: 1 })
    expect(named(counted, 'key-concepts')).toMatchObject({ uses: 0, reports: 0 })
    const trace = await env.DB.prepare('SELECT trace FROM tutor_runs WHERE user_id = ?').bind(learner.id).first<string>('trace')
    expect(JSON.parse(trace!).toolCalls).toContainEqual(expect.objectContaining({ name: 'use_skill', skill: 'self-check', skillId: selfCheck.id }))
    const renamed = 'practice-quiz'
    const afterRename = await json(await save(editor.cookie, selfCheck.id, { ...selfCheck, markdown: selfCheck.markdown.replace('name: self-check', `name: ${renamed}`) }))
    expect(named(afterRename.skills, renamed)).toMatchObject({ id: selfCheck.id, uses: 2, reports: 1 })
    const replacement = newId()
    const afterReuse = await json(await save(editor.cookie, replacement, { ...draft, name: 'self-check' }))
    expect(named(afterReuse.skills, 'self-check')).toMatchObject({ id: replacement, uses: 0, reports: 0 })
    await sql("UPDATE tutor_runs SET started_at = started_at - ? WHERE user_id = ?", (tutorSkillLimits.usageDays + 1) * dayMs, learner.id)
    expect(named((await json(await skills(reader.cookie))).skills, renamed)).toMatchObject({ uses: 1, reports: 1 })
  })

  it('runs draft trials against the editor’s daily allowance without storing their contents', async () => {
    const { staff, reader, editor } = await staffAccounts()
    const { configuration } = await useModelProvider(staff.cookie)
    const dailyTokens = aiUsageLimits.minDailyTokens
    await json(await manage(staff.cookie, '/ai/usage', 'PUT', { dailyTokens, revision: configuration.revision }))
    // The provider double reports 20 tokens a request. A trial loads the skill, then answers, so exactly one fits the budget.
    await sql('INSERT INTO ai_daily_usage (user_id, day, tokens) VALUES (?, ?, ?)', editor.id, usageDay(), dailyTokens - 40)
    const trial = { markdown: markdown(draft), question: 'Show me how to find the total resistance.', locale: 'en' }
    expect((await manage(reader.cookie, '/ai/skills/trial', 'POST', trial)).status).toBe(403)
    // The draft is offered as a tutor run offers enabled skills: by name and description, loaded with use_skill.
    scriptTool(request => systemPrompt(request).includes(`- ${draft.name}: ${draft.description}`), 'use_skill', { name: draft.name },
      result => ({ content: `Following: ${result.instructions}` }))
    const calls = modelProvider.calls.length
    expect(await json(await manage(editor.cookie, '/ai/skills/trial', 'POST', trial))).toEqual({ explanation: `Following: ${draft.instructions}` })
    expect(systemPrompt(modelProvider.lastChat().body)).not.toContain(draft.instructions)
    expect(modelProvider.calls).toHaveLength(calls + 2)
    expect(await env.DB.prepare('SELECT tokens FROM ai_daily_usage WHERE user_id = ?').bind(editor.id).first('tokens')).toBe(dailyTokens)
    expect(await json(await manage(editor.cookie, '/ai/skills/trial', 'POST', trial), 429)).toEqual({ error: 'ai_daily_limit' })
    expect(modelProvider.calls).toHaveLength(calls + 2)
    expect(await env.DB.prepare('SELECT 1 FROM tutor_runs WHERE user_id = ?').bind(editor.id).first()).toBeNull()
  })
})
