// Asks a real model the made-up questions in evaluation/tutor-cases.mjs through the assistant's own loop and instructions.
// No database, no site and nobody's records. Without --live it says what it would ask. --without leaves a skill out, to see
// what the answers are like when it is not there.
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { assistantJob, assistantLimits, findLocale, hostedAiProfileDefaults, normalizeAiEndpoint } from '@testready/shared'
import { hostedModel, profileModel } from '../src/ai/text/model'
import { assistantInstructions } from '../src/assistant/answers/instructions'
import { answer } from '../src/assistant/answers/run'
import { calculateTool, skillTool } from '../src/assistant/answers/tools'
import { skillMarkdownField } from '../src/teaching/skill-file'
import { cases } from './evaluation/tutor-cases.mjs'

const { values } = parseArgs({ options: { skills: { type: 'string', default: '../tutor-skills' }, live: { type: 'boolean' }, case: { type: 'string', multiple: true }, without: { type: 'string', multiple: true, default: [] } } })
const found = readdirSync(values.skills, { withFileTypes: true }).filter(entry => entry.isDirectory())
  .map(({ name }) => ({ id: name, ...skillMarkdownField.parse(readFileSync(join(values.skills, name, 'SKILL.md'), 'utf8')) }))
const unknown = values.without.filter(name => !found.some(skill => skill.name === name))
if (unknown.length) throw Error(`No such skill: ${unknown.join(', ')}`)
const skills = found.filter(({ name }) => !values.without.includes(name))
const selected = cases.filter(({ id }) => !values.case || values.case.includes(id))
if (!selected.length) throw Error('No such case')

function evalModel() {
  const { TUTOR_EVAL_ENDPOINT, TUTOR_EVAL_MODEL: model, TUTOR_EVAL_KEY: key } = process.env
  const endpoint = TUTOR_EVAL_ENDPOINT && normalizeAiEndpoint(TUTOR_EVAL_ENDPOINT)
  if (!endpoint || !model || !key) throw Error('Set TUTOR_EVAL_ENDPOINT, TUTOR_EVAL_MODEL and TUTOR_EVAL_KEY for --live')
  const profile = { provider: 'openai-compatible', model, endpoint, ...hostedAiProfileDefaults, temperature: 0, topP: null }
  return hostedModel(profileModel(profile), profile, key)
}
const hosted = values.live && evalModel()

for (const { id, skill, kind, page, question, history, locale, review } of selected) {
  const instructions = assistantInstructions({ systemPrompt: '', job: assistantJob({ kind }), language: findLocale(locale).name, pages: '#/o/example', changes: false, guide: null, skills })
  if (!hosted) { console.log(JSON.stringify({ id, skill, review, instructionChars: instructions.length })); continue }
  const [trace, began] = [{ rounds: [], tools: [], content: { steps: [] } }, Date.now()]
  const result = await answer({ hosted, remaining: Infinity, record: async () => Infinity }, {
    instructions, history, question: `<page>\n${JSON.stringify(page)}\n</page>\n\n${question}`, tools: [calculateTool, ...skills.length ? [skillTool(skills)] : []],
    signal: AbortSignal.timeout(assistantLimits.runMs), mayGoOn: async () => {}, tell: () => {}, bounds: assistantLimits.talk,
  }, trace).then(reply => ({ reply }), error => { process.exitCode = 1; return { error: error.constructor.name } })
  const loaded = trace.content.steps.flatMap(({ calls }) => calls.flatMap(({ name, input }) => name === 'use_skill' ? [input.name] : []))
  const tokens = trace.rounds.reduce((sum, { inputTokens, outputTokens }) => sum + inputTokens + outputTokens, 0)
  console.log(JSON.stringify({ id, skill, review, ...result, loaded, tokens, elapsedMs: Date.now() - began, rounds: trace.rounds.length, tools: trace.tools.map(({ name }) => name) }))
}
