// Asks a real model the made-up questions in evaluation/tutor-cases.mjs through the assistant's own loop and instructions.
// No database, no site and nobody's records. Without --live it says what it would ask.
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

const { values } = parseArgs({ options: { skills: { type: 'string', default: '../tutor-skills' }, live: { type: 'boolean' }, case: { type: 'string', multiple: true } } })
const skills = readdirSync(values.skills, { withFileTypes: true }).filter(entry => entry.isDirectory())
  .map(({ name }) => ({ id: name, ...skillMarkdownField.parse(readFileSync(join(values.skills, name, 'SKILL.md'), 'utf8')) }))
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

for (const { id, kind, page, question, history, locale, review } of selected) {
  const instructions = assistantInstructions({ systemPrompt: '', job: assistantJob({ kind }), language: findLocale(locale).name, pages: '#/o/example', changes: false, guide: null, skills })
  if (!hosted) { console.log(JSON.stringify({ id, review, instructionChars: instructions.length })); continue }
  const [trace, began] = [{ rounds: [], tools: [] }, Date.now()]
  const result = await answer({ hosted, remaining: Infinity, record: async () => Infinity }, {
    instructions, history, question: `<page>\n${JSON.stringify(page)}\n</page>\n\n${question}`, tools: [calculateTool, skillTool(skills)],
    signal: AbortSignal.timeout(assistantLimits.runMs), mayGoOn: async () => {}, tell: () => {}, bounds: assistantLimits.talk,
  }, trace).then(reply => ({ reply }), error => { process.exitCode = 1; return { error: error.constructor.name } })
  console.log(JSON.stringify({ id, review, ...result, elapsedMs: Date.now() - began, rounds: trace.rounds.length, tools: trace.tools.map(({ name }) => name) }, null, 1))
}
