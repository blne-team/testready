import { agentLimits, aiTraceRetentionLimits, minuteMs, tutorConversationLimits, type Locale } from '@testready/shared'
import type { TextKey } from '@/i18n/messages'
import type { useI18nStore } from '@/i18n/store'

export type PolicyKind = 'privacy' | 'terms'

type PolicyLoader = () => Promise<{ default: string }>

/** Every locale's privacy policy and terms, each fetched when first opened. The record type requires both for every locale. */
export const policies: Record<Locale, Record<PolicyKind, PolicyLoader>> = {
  zh: { privacy: () => import('./zh/privacy.md?raw'), terms: () => import('./zh/terms.md?raw') },
  en: { privacy: () => import('./en/privacy.md?raw'), terms: () => import('./en/terms.md?raw') },
  ja: { privacy: () => import('./ja/privacy.md?raw'), terms: () => import('./ja/terms.md?raw') },
  ko: { privacy: () => import('./ko/privacy.md?raw'), terms: () => import('./ko/terms.md?raw') },
  es: { privacy: () => import('./es/privacy.md?raw'), terms: () => import('./es/terms.md?raw') },
  fr: { privacy: () => import('./fr/privacy.md?raw'), terms: () => import('./fr/terms.md?raw') },
  de: { privacy: () => import('./de/privacy.md?raw'), terms: () => import('./de/terms.md?raw') },
  ru: { privacy: () => import('./ru/privacy.md?raw'), terms: () => import('./ru/terms.md?raw') },
  ar: { privacy: () => import('./ar/privacy.md?raw'), terms: () => import('./ar/terms.md?raw') },
}

/** The interface's labels a policy names, so it says exactly what the page shows: `{settings} → {privacyData}`. */
const policyLabels = {
  settings: 'settingsTitle',
  signInMethods: 'settingsSignInHeading',
  privacyData: 'settingsPrivacyHeading',
  connectedAgents: 'settingsAgentsHeading',
  downloadMyData: 'accountExport',
  saveConversations: 'settingsSaveAiConversations',
  reportAnswer: 'workspaceTutorReport',
  lectureFeedback: 'lectureFeedback',
  readAloud: 'tutorVoiceRead',
  disconnect: 'settingsAgentDisconnect',
  agentRead: 'agentAccessRead',
  agentAuthor: 'agentAccessAuthor',
  search: 'navSearch',
  practice: 'savedPracticeTitle',
  learning: 'learningTitle',
} as const satisfies Record<string, TextKey>

/**
 * What each `{name}` in a policy stands for: the site's name, the limits it states, as the interface language counts them,
 * and the interface's labels.
 */
export function policyValues(i18n: Pick<ReturnType<typeof useI18nStore>, 't' | 'n'>): Record<string, string> {
  const days = (count: number) => i18n.t('settingsSaveAiConversationsDays', { n: i18n.n(count) }, count)
  const minutes = (count: number) => i18n.t('examStartMinutes', { n: i18n.n(count) }, count)
  return {
    appName: i18n.t('appName'),
    retentionDefault: days(aiTraceRetentionLimits.defaultDays),
    retentionMax: days(aiTraceRetentionLimits.maxDays),
    searchContinuity: minutes(tutorConversationLimits.searchTtlMs / minuteMs),
    agentConnection: days(agentLimits.sessionDays),
    ...Object.fromEntries(Object.entries(policyLabels).map(([name, key]) => [name, i18n.t(key)])),
  }
}

/** A policy's Markdown with its placeholders filled in from `values`. */
export const policyText = (markdown: string, values: Record<string, string>) =>
  markdown.replace(/\{(\w+)\}/g, (placeholder, name: string) => values[name] ?? placeholder)
