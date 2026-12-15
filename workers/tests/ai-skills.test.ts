import { env } from 'cloudflare:workers'
import { describe, expect, it, onTestFinished } from 'vitest'
import { aiSystemPromptLimits, aiUsageLimits, newId, requestBodyLimits, tutorLimits, tutorSkillLimits, dayMs } from '@testready/shared'
import { exampleSkills, spendAllowance, useModelProvider } from './helpers/ai'
import { api, call, expectStatus, json, manage } from './helpers/api'
import { skillMarkdownField } from '../src/tutor/skill-file'
import { requestTokens, systemPrompt, userInput } from './helpers/completion'
import {
  auditEvents, command, mixedQuestions, owner, publishedPractice, searching, signedIn, sql, startAttempt, unique, choose,
} from './helpers/fixtures'
import { modelProvider } from './helpers/model-provider'
import { askPracticeTutor, askSearchTutor, reportTurn, scriptTool } from './helpers/tutor'

const draft = {
  name: 'worked-example',
  description: 'The learner asks to see a problem solved step by step.',
  instructions: 'Solve a similar problem one step at a time, then ask the learner to solve the original.',
  enabled: true,
  revision: null as number | null,
}
const skills = (cookie: string) => manage(cookie, '/ai/skills')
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
/** A skill name no other test uses, since skill names are unique across the site and every test in the file shares it. */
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
    expect((await skills(reader.cookie)).status).toBe(200)

    const id = newId()
    const skill = { ...draft, name: unique('worked-example') }
    expect((await save(reader.cookie, id, skill)).status).toBe(403)
    expect((await save(learner.cookie, id, skill)).status).toBe(403)
    const created = named((await json(await save(editor.cookie, id, skill))).skills, skill.name)
    expect(created).toMatchObject({ id, name: skill.name, description: draft.description, markdown: markdown(skill), revision: 0, uses: 0, reports: 0 })
    const stored = await env.DB.prepare('SELECT markdown FROM tutor_skills WHERE id = ?').bind(id).first('markdown')
    expect(stored).toBe(created.markdown)
    expect((await save(editor.cookie, id, skill)).status).toBe(409)

    const changes = await Promise.all([
      save(editor.cookie, id, { ...skill, revision: 0, description: 'First change.' }),
      save(staff.cookie, id, { ...skill, revision: 0, description: 'Second change.' }),
    ])
    expect(changes.map(response => response.status).sort()).toEqual([200, 409])
    expect(await json(await save(editor.cookie, newId(), skill), 409)).toEqual({ error: 'tutor_skill_name_taken' })

    const audit = (await auditEvents(staff.cookie))
      .filter((event: { action: string; targetId: string }) => event.action === 'ai.tutor_skill_saved' && event.targetId === id)
    expect(audit).toHaveLength(2)
    expect(audit[0].detail).toEqual({ name: skill.name, enabled: true })
  })

  it('import the example skills in tutor-skills/ as they are, each named by its folder', async () => {
    const { editor } = await staffAccounts()
    expect(exampleSkills.map(skill => skill.folder).sort())
      .toEqual([
        'check-my-working', 'explain-concept', 'guided-practice', 'reference-lookup', 'review-mistakes',
        'self-check', 'study-review', 'teach-it-back', 'visual-explanation', 'worked-example',
      ])
    for (const { folder, markdown: file } of exampleSkills) {
      const parsed = skillMarkdownField.safeParse(file)
      expect(parsed.success, folder).toBe(true)
      expect(parsed.data!.name).toBe(folder)
      const id = newId()
      // Imported disabled, as each test of the file shares the site's enabled limit.
      const listed = named((await json(await save(editor.cookie, id, { markdown: file, enabled: false, revision: null }))).skills, folder)
      expect(listed).toMatchObject({ id, description: parsed.data!.description, markdown: file, enabled: false, revision: 0 })
    }
  })

  it('round-trips an imported SKILL.md and accepts a new file for the same skill', async () => {
    const { editor } = await staffAccounts()
    const id = newId()
    const name = unique('worked-example')
    const imported = `---\r\nname: ${name}\r\ndescription: >\r\n  Teach with a worked example.\r\n---\r\n\r\n# Example\r\n\r\nWork through the steps.\r\n`
    const created = named((await json(await save(editor.cookie, id, { markdown: imported, enabled: true, revision: null }))).skills, name)
    expect(created.markdown).toBe(imported)
    const exported = named((await json(await skills(editor.cookie))).skills, name).markdown
    expect(exported).toBe(imported)
    const updatedFile = exported.replace('Work through the steps.', 'Check the answer.')
    const updated = named((await json(await save(editor.cookie, id, { markdown: updatedFile, enabled: true, revision: 0 }))).skills, name)
    expect(updated).toMatchObject({ id, revision: 1, markdown: updatedFile })
  })

  it('reject names, descriptions and instructions outside the limits, and more enabled skills than allowed', async () => {
    const { editor } = await staffAccounts()
    const other = { ...draft, name: unique('another-skill') }
    for (const invalid of [
      { name: 'Worked Example' }, { name: '-starts-with-hyphen' }, { name: 'x'.repeat(41) }, { description: ' ' },
      { description: 'x'.repeat(tutorSkillLimits.description + 1) }, { instructions: 'x'.repeat(tutorSkillLimits.instructions + 1) },
      { enabled: 'yes' }, { revision: -1 },
    ]) expect((await save(editor.cookie, newId(), { ...other, ...invalid })).status, JSON.stringify(invalid).slice(0, 60)).toBe(400)

    const enabled = await env.DB.prepare('SELECT COUNT(*) AS count FROM tutor_skills WHERE enabled = 1').first<number>('count')
    // The extra skills fill the site's enabled limit for this test only, so later tests can still enable theirs.
    const extras: string[] = []
    onTestFinished(() => sql('DELETE FROM tutor_skills WHERE id IN (SELECT value FROM json_each(?))', JSON.stringify(extras)).then(() => undefined))
    for (let index = enabled!; index < tutorSkillLimits.enabled; index++) {
      const name = unique(`extra-skill-${index}`)
      extras.push(newId())
      await sql('INSERT INTO tutor_skills (id, name, markdown, enabled, revision, updated_at) VALUES (?, ?, ?, 1, 0, 0)',
        extras.at(-1), name, markdown({ ...draft, name }))
    }
    expect(await json(await save(editor.cookie, newId(), other), 409)).toEqual({ error: 'tutor_skill_limit' })
    const disabled = newId()
    await json(await save(editor.cookie, disabled, { ...other, enabled: false }))
    expect(await json(await save(editor.cookie, disabled, { ...other, enabled: true, revision: 0 }), 409)).toEqual({ error: 'tutor_skill_limit' })
  })

  it('offers enabled skills and keeps use and report counts with the skill through a rename', async () => {
    const { staff, reader, editor, learner } = await staffAccounts()
    await useModelProvider(staff.cookie)
    // The test's own skills, so the seeded ones and their counts stay as other tests read them.
    const quiz = { ...draft, name: unique('self-check'), instructions: 'Ask one question at a time, then say whether the answer is right and why.' }
    const hidden = { ...draft, name: unique('teach-it-back') }
    const quizId = newId()
    const hiddenId = newId()
    await json(await save(editor.cookie, quizId, quiz))
    await json(await save(editor.cookie, hiddenId, hidden))
    await json(await save(editor.cookie, hiddenId, { ...hidden, enabled: false, revision: 0 }))

    scriptTool(request => userInput(request).question === 'Quiz me on series circuits', 'use_skill', { name: quiz.name },
      result => ({ content: result.instructions.includes('one question at a time') ? 'Question 1: what flows?' : 'Missing instructions.' }))
    expect((await askSearchTutor(learner.cookie, { question: 'Quiz me on series circuits' })).explanation).toBe('Question 1: what flows?')
    const offered = modelProvider.calls.find(entry => entry.body?.tools?.some(tool => tool.function.name === 'use_skill'))!.body!
    expect(systemPrompt(offered)).toContain(`- ${quiz.name}: `)
    expect(systemPrompt(offered)).not.toContain(hidden.name)
    expect(JSON.stringify(offered.tools)).not.toContain(hidden.name)

    // A Practice Tutor reply that used the skill and that the learner reported counts against it.
    const practice = await publishedPractice(staff.cookie, mixedQuestions())
    const student = await signedIn('student', { permissions: ['practice.view', 'practice.submit', 'practice.answers', 'practice.explain'] })
    const { path } = await startAttempt(student.cookie, { slug: practice.slug, version: 1 })
    const questionId = practice.questions[0]!.id
    await json(await command(student.cookie, path, 0, { type: 'answer', questionId, response: choose('B') }))
    scriptTool(request => systemPrompt(request).includes('practice question') && !!userInput(request).prompt, 'use_skill', { name: quiz.name },
      () => ({ content: 'Try these questions.' }))
    const reply = await askPracticeTutor(student.cookie, path, questionId)
    await expectStatus(reportTurn(student.cookie, reply.turnId), 204)

    const counted = (await json(await skills(reader.cookie))).skills
    const selfCheck = named(counted, quiz.name)
    expect(selfCheck).toMatchObject({ id: quizId, uses: 2, reports: 1 })
    expect(named(counted, hidden.name)).toMatchObject({ id: hiddenId, uses: 0, reports: 0 })
    const trace = await env.DB.prepare('SELECT trace FROM tutor_runs WHERE user_id = ?').bind(learner.id).first<string>('trace')
    expect(JSON.parse(trace!).toolCalls).toContainEqual(expect.objectContaining({ name: 'use_skill', skill: quiz.name, skillId: selfCheck.id }))
    const renamed = unique('practice-quiz')
    const afterRename = await json(await save(editor.cookie, selfCheck.id, { ...selfCheck, markdown: selfCheck.markdown.replace(`name: ${JSON.stringify(quiz.name)}`, `name: ${renamed}`) }))
    expect(named(afterRename.skills, renamed)).toMatchObject({ id: selfCheck.id, uses: 2, reports: 1 })
    const replacement = newId()
    const afterReuse = await json(await save(editor.cookie, replacement, { ...draft, name: quiz.name }))
    expect(named(afterReuse.skills, quiz.name)).toMatchObject({ id: replacement, uses: 0, reports: 0 })
    await sql("UPDATE tutor_runs SET started_at = started_at - ? WHERE user_id = ?", (tutorSkillLimits.usageDays + 1) * dayMs, learner.id)
    expect(named((await json(await skills(reader.cookie))).skills, renamed)).toMatchObject({ uses: 1, reports: 1 })
  })

  it('take a skill and a trial at their longest in a script of three bytes a character', async () => {
    const { staff, editor } = await staffAccounts()
    await useModelProvider(staff.cookie)
    const name = unique('long-skill')
    const long = { name, description: '説'.repeat(tutorSkillLimits.description), instructions: '練習'.repeat(tutorSkillLimits.instructions / 2) }
    expect(named((await json(await save(editor.cookie, newId(), { ...long, enabled: false, revision: null }))).skills, name).name).toBe(name)
    const trial = {
      question: '問'.repeat(tutorLimits.questionChars), locale: 'en', skill: markdown(long), systemPrompt: '方針'.repeat(aiSystemPromptLimits.chars / 2),
    }
    expect(new TextEncoder().encode(JSON.stringify(trial)).length).toBeGreaterThan(requestBodyLimits.default)
    expect((await json(await call(`${api}/tutor/trials`, { cookie: editor.cookie, method: 'POST', body: trial }))).explanation).toEqual(expect.any(String))
  })

  it('runs draft trials against the editor’s daily allowance without storing their contents', async () => {
    const { staff, reader, editor } = await staffAccounts()
    const { configuration } = await useModelProvider(staff.cookie)
    const dailyTokens = 1000
    await json(await manage(staff.cookie, '/ai/usage', 'PUT', { dailyTokens, revision: configuration.revision }))
    onTestFinished(async () => {
      const { revision } = await json(await manage(staff.cookie, '/ai'))
      await json(await manage(staff.cookie, '/ai/usage', 'PUT', { dailyTokens: aiUsageLimits.defaultDailyTokens, revision }))
    })
    // A trial loads the skill, then answers, so exactly one fits the budget.
    await spendAllowance(editor.id, dailyTokens - 2 * requestTokens)
    const trial = { skill: markdown(draft), question: 'Show me how to find the total resistance.', locale: 'en' }
    const tryDraft = (cookie: string) => call(`${api}/tutor/trials`, { cookie, method: 'POST', body: trial })
    expect((await tryDraft(reader.cookie)).status).toBe(403)
    // The draft is offered as a tutor run offers enabled skills: by name and description, loaded with use_skill.
    scriptTool(request => systemPrompt(request).includes(`- ${draft.name}: ${draft.description}`), 'use_skill', { name: draft.name },
      result => ({ content: `Following: ${result.instructions}` }))
    const calls = modelProvider.calls.length
    expect(await json(await tryDraft(editor.cookie))).toEqual({ explanation: `Following: ${draft.instructions}` })
    expect(systemPrompt(modelProvider.lastChat().body)).not.toContain(draft.instructions)
    expect(modelProvider.calls).toHaveLength(calls + 2)
    expect(await env.DB.prepare('SELECT tokens FROM ai_daily_usage WHERE user_id = ?').bind(editor.id).first('tokens')).toBe(dailyTokens)
    expect(await json(await tryDraft(editor.cookie), 429)).toEqual({ error: 'ai_daily_limit' })
    expect(modelProvider.calls).toHaveLength(calls + 2)
    expect(await env.DB.prepare('SELECT 1 FROM tutor_runs WHERE user_id = ?').bind(editor.id).first()).toBeNull()
  })

  it('try a draft of a new name only while the enabled skills leave room for it', async () => {
    const { staff, editor } = await staffAccounts()
    await useModelProvider(staff.cookie)
    const { count } = (await env.DB.prepare('SELECT COUNT(*) AS count FROM tutor_skills WHERE enabled = 1').first<{ count: number }>())!
    const filler = Array.from({ length: Math.max(0, tutorSkillLimits.enabled - count) }, () => newId())
    await env.DB.batch(filler.map(id => env.DB.prepare(`INSERT INTO tutor_skills (id, name, markdown, enabled, revision, updated_at)
      VALUES (?1, ?1, ?2, 1, 0, 0)`).bind(id, markdown({ ...draft, name: id }))))
    onTestFinished(async () => { await env.DB.prepare('DELETE FROM tutor_skills WHERE id IN (SELECT value FROM json_each(?))').bind(JSON.stringify(filler)).run() })
    const trial = { skill: markdown({ ...draft, name: 'one-more-skill' }), question: 'Show me.', locale: 'en' }
    expect(await json(await call(`${api}/tutor/trials`, { cookie: editor.cookie, method: 'POST', body: trial }), 409)).toEqual({ error: 'tutor_skill_limit' })
  })
})
