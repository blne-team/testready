import type { SchemaIssueReason } from '@testready/shared'
import type { CountKey, TextKey } from '@/i18n/messages'
import type { useI18nStore } from '@/i18n/store'
import { codeMessage } from './useRequestTask'

/**
 * An issue a shared schema found in a value, as Zod reports it: its code, where in the value it is (`path`), the limits
 * or values it names, and a custom issue's `params` (`issueParams`: its reason, or a limit's error code, `refusedAs`).
 */
export interface SchemaIssue {
  code: string
  path: PropertyKey[]
  message: string
  params?: Record<string, unknown>
  origin?: string
  maximum?: unknown
  minimum?: unknown
  expected?: unknown
  values?: unknown[]
  keys?: string[]
}

type I18n = ReturnType<typeof useI18nStore>

/** The message of each reason a shared schema gives for a custom issue; it names the values the issue's `params` carry. */
const reasonMessages: Record<SchemaIssueReason, TextKey> = {
  id_taken: 'schemaIdTaken',
  region_missing: 'schemaRegionMissing',
  box_needed: 'schemaBoxNeeded',
  box_unwanted: 'schemaBoxUnwanted',
  plot_in_flow: 'schemaPlotInFlow',
  drawing_in_flow: 'schemaDrawingInFlow',
  alt_unwanted: 'schemaAltUnwanted',
  alt_needed: 'schemaAltNeeded',
  words_missing: 'schemaWordsMissing',
  object_missing: 'schemaObjectMissing',
  part_missing: 'schemaPartMissing',
  already_added: 'schemaAlreadyAdded',
  not_added: 'schemaNotAdded',
  ask_not_question: 'schemaAskNotQuestion',
  ask_not_added: 'schemaAskNotAdded',
  illustration: 'schemaIllustration',
  scenario_state: 'schemaScenarioState',
  motion_target: 'schemaMotionTarget',
  motion_interval: 'schemaMotionInterval',
  phrase_missing: 'schemaPhraseMissing',
  phrase_near: 'schemaPhraseNear',
  phrase_repeated: 'schemaPhraseRepeated',
  say_not_spoken: 'schemaSayNotSpoken',
  moment_mixed: 'schemaMomentMixed',
  moment_order: 'schemaMomentOrder',
  erase_in_flow: 'schemaEraseInFlow',
  object_readded: 'schemaObjectReadded',
  cue_across_clips: 'schemaCueAcrossClips',
  model_rod: 'schemaModelRod',
  model_shapes: 'schemaModelShapes',
  quantity_missing: 'schemaQuantityMissing',
  quantity_off: 'schemaQuantityOff',
  plot_needs_range: 'schemaPlotNeedsRange',
  control_unused: 'schemaControlUnused',
  point_drag: 'schemaPointDrag',
  box_outside: 'schemaBoxOutside',
  cites_repeated: 'schemaCitesRepeated',
  points_odd: 'schemaPointsOdd',
  plot_expression: 'schemaPlotExpression',
  axis_order: 'schemaAxisOrder',
  macros_many: 'schemaMacrosMany',
  option_ids: 'schemaOptionIds',
  correct_option: 'schemaCorrectOption',
  blanks_empty: 'schemaBlanksEmpty',
}

/** A size limit's message by what it bounds: a text's characters, a list's entries, or a number. */
const sizeMessages: Record<'too_big' | 'too_small', { text: CountKey; list: CountKey; number: TextKey }> = {
  too_big: { text: 'schemaTextLong', list: 'schemaListLong', number: 'schemaNumberLarge' },
  too_small: { text: 'schemaTextShort', list: 'schemaListShort', number: 'schemaNumberSmall' },
}

const isReason = (value: unknown): value is SchemaIssueReason => typeof value === 'string' && Object.hasOwn(reasonMessages, value)
const named = (params: Record<string, unknown> = {}) =>
  Object.fromEntries(Object.entries(params).filter(([name]) => name !== 'reason').map(([name, value]) => [name, String(value)]))

/** What `issue` says is wrong, in the interface language. */
export function schemaIssueText(issue: SchemaIssue, i18n: I18n): string {
  const { code, params } = issue
  if (code === 'custom') {
    if (isReason(params?.reason)) return i18n.t(reasonMessages[params.reason], named(params))
    const limited = typeof params?.limit === 'string' ? codeMessage(params.limit) : undefined
    return i18n.t(limited ?? 'schemaInvalid')
  }
  if (code === 'too_big' || code === 'too_small') {
    const bound = Number(code === 'too_big' ? issue.maximum : issue.minimum)
    const messages = sizeMessages[code]
    if (issue.origin === 'string') return code === 'too_small' && bound === 1 ? i18n.t('schemaEmpty') : i18n.t(messages.text, bound)
    if (issue.origin === 'array' || issue.origin === 'set') return i18n.t(messages.list, bound)
    return i18n.t(messages.number, { n: i18n.n(bound) })
  }
  if (code === 'invalid_type') return i18n.t('schemaType', { expected: String(issue.expected) })
  if (code === 'invalid_value') return i18n.t('schemaValue', { values: i18n.formatList((issue.values ?? []).map(value => JSON.stringify(value)), 'disjunction') })
  if (code === 'unrecognized_keys') return i18n.t('schemaKeys', { keys: i18n.formatList(issue.keys ?? [], 'conjunction') })
  if (code === 'invalid_format') return i18n.t('schemaFormat')
  return i18n.t('schemaInvalid')
}

/** `issue` with where it is in the value, such as "pages.0.objects.3.box: …". */
export const schemaIssueLine = (issue: SchemaIssue, i18n: I18n) =>
  i18n.t('schemaIssueAt', { path: issue.path.map(String).join('.') || '—', problem: schemaIssueText(issue, i18n) })
