// Opt-in evaluation of the real tutor loop. No D1, site credentials or user records.
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { findLocale, hostedAiProfileDefaults, normalizeAiEndpoint, tutorLimits, tutorSkillLimits } from '@testready/shared'
import { hostedModel, profileModel } from '../src/ai/model'
import { tutorInstructions, explainWithTutor } from '../src/tutor/agent'
import { boardTools, partialBoardContext } from '../src/tutor/board-tools'
import { skillMarkdownField } from '../src/tutor/skill-file'
import { cases } from './evaluation/tutor-cases.mjs'

const { values } = parseArgs({ options: {
  skills: { type: 'string', default: '../tutor-skills' }, live: { type: 'boolean' },
  case: { type: 'string', multiple: true },
} })
const skills = readdirSync(values.skills, { withFileTypes: true }).filter(entry => entry.isDirectory()).map(({ name }) => {
  const file = readFileSync(join(values.skills, name, 'SKILL.md'), 'utf8')
  const skill = skillMarkdownField.parse(file)
  if (skill.name !== name) throw Error('Skill name must match folder ' + name)
  return { id: name, ...skill }
}).sort((a, b) => a.name.localeCompare(b.name))
if (!skills.length || skills.length > tutorSkillLimits.enabled) throw Error('Invalid number of skills')
const selected = values.case?.map(id => {
  const found = cases.find(entry => entry.id === id)
  if (!found) throw Error('Unknown case ' + id)
  return found
}) ?? cases

function scenario({ kind = 'search', locale = 'en', context, question, board, newPage, history = [], passages }) {
  const state = kind === 'lecture' || kind === 'board'
    ? { view: { x: 0, y: 0, width: 960, height: 640 }, selection: [], items: [], ...board, ...(board?.partialBoard && partialBoardContext), newPage } : undefined
  const drawing = state && boardTools({ ...state, lesson: state.lessonObjects ?? [],
    unansweredStop: state.lessonObjects?.some(item => item.answered === false), pageSpot: async () => ({ x: 0, y: 800 }) },
    locale, () => {}, [])
  const instructions = tutorInstructions({ systemPrompt: '', kind, language: findLocale(locale).name, skills, drawing: drawing?.instructions,
    catalog: false, materials: !!passages, mistakes: false, images: false })
  const input = { instructions, message: question, history, context, turnData: { ...(state && { boardState: state }), ...(passages && { studyMaterials: passages }) },
    maxTokens: drawing ? tutorLimits.drawingReplyTokens : tutorLimits.replyTokens }
  const tools = { skills, drawing, materials: passages && { lookup: async () => passages } }
  return { input, tools }
}

function evalModel() {
  const { TUTOR_EVAL_ENDPOINT, TUTOR_EVAL_MODEL: model, TUTOR_EVAL_KEY: key } = process.env
  const endpoint = TUTOR_EVAL_ENDPOINT && normalizeAiEndpoint(TUTOR_EVAL_ENDPOINT)
  if (!endpoint || !model || !key) throw Error('Set TUTOR_EVAL_ENDPOINT, TUTOR_EVAL_MODEL and TUTOR_EVAL_KEY for --live')
  const profile = { provider: 'openai-compatible', model, endpoint, ...hostedAiProfileDefaults, temperature: 0, topP: null }
  return hostedModel(profileModel(profile), profile, key)
}

const hosted = values.live && evalModel()
for (const entry of selected) {
  const { input, tools } = scenario(entry)
  const { id, review } = entry
  if (!hosted) {
    console.log(JSON.stringify({ id, review, skills: skills.map(skill => skill.name), promptChars: input.instructions.length }))
    continue
  }
  const trace = { modelRounds: [], toolCalls: [] }
  const started = Date.now()
  let answer, error
  try {
    const learner = { hosted, remaining: Infinity, record: async () => Infinity }
    answer = (await explainWithTutor(learner, { ...input, signal: AbortSignal.timeout(tutorLimits.activeMs) }, { ...tools, trace })).explanation
  } catch (cause) {
    error = { type: cause.constructor.name, status: trace.modelRounds.at(-1)?.status }
    process.exitCode = 1
  }
  const proposal = error ? undefined : tools.drawing?.proposal()
  const checks = proposal && entry.inspect?.(proposal.shapes)
  const tokens = field => trace.modelRounds.reduce((sum, round) => sum + round[field], 0)
  console.log(JSON.stringify({ id, model: hosted.model.id, review, answer, error, elapsedMs: Date.now() - started,
    inputTokens: tokens('inputTokens'), outputTokens: tokens('outputTokens'), calls: trace.toolCalls, checks, proposal }))
  if (error?.status === 401 || error?.status === 403) break
}
