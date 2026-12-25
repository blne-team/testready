import type { Component } from 'vue'
import type { OrganizationSettings, Role, SettingsSection } from '@testready/shared'
import type { useRoleNames } from '@/app/access/accessWords'
import type { TextKey } from '@/i18n/messages'
import type { useI18nStore } from '@/i18n/store'
import { domainIcons } from '@/ui/domainIcons'
import AgentsSection from './sections/AgentsSection.vue'
import JoiningSection from './sections/JoiningSection.vue'
import LanguagesSection from './sections/LanguagesSection.vue'
import LimitsSection from './sections/LimitsSection.vue'
import RetentionSection from './sections/RetentionSection.vue'
import SubjectsSection from './sections/SubjectsSection.vue'

/** What puts a section into words: the interface's language, and the names of roles. */
interface Words { i18n: ReturnType<typeof useI18nStore>; roleName: ReturnType<typeof useRoleNames>['nameOf']; roles: readonly Role[] | undefined }
interface Section<S extends SettingsSection> {
  title: TextKey
  icon: Component
  /** How it stands now, so that the list says it without being opened. */
  now: (value: OrganizationSettings[S], words: Words) => string
  editor: Component
}

/** The sections in the order the page lists them. The type check keeps them complete. */
export const sections: { [S in SettingsSection]: Section<S> } = {
  languages: {
    title: 'siteLanguagesTitle', icon: domainIcons.languages, editor: LanguagesSection,
    now: ({ enabled }, { i18n }) => i18n.formatList(enabled.map(i18n.languageName), 'conjunction'),
  },
  registration: {
    title: 'settingsJoining', icon: domainIcons.joining, editor: JoiningSection,
    now: ({ open, domains }, { i18n }) => !open ? i18n.t('settingsJoiningInvited') : domains.length ? i18n.t('settingsJoiningDomains', { domains: i18n.formatList(domains, 'disjunction') }) : i18n.t('settingsJoiningAnyone'),
  },
  agents: {
    title: 'settingsAgentsHeading', icon: domainIcons.agent, editor: AgentsSection,
    now: ({ allowed, roleId }, { i18n, roleName, roles }) => !allowed ? i18n.t('settingsAgentsOff') : roleId === null ? i18n.t('settingsAgentsAsPerson')
      : i18n.t('settingsAgentsAtMost', { role: roleName(roleId, roles?.find(role => role.id === roleId)?.name ?? '…') }),
  },
  subjects: {
    title: 'settingsSubjects', icon: domainIcons.subject, editor: SubjectsSection,
    now: (subjects, { i18n }) => subjects.length ? i18n.formatList(subjects.map(({ name }) => name), 'conjunction') : i18n.t('settingsSubjectsNone'),
  },
  limits: {
    title: 'siteLimitsTitle', icon: domainIcons.limit, editor: LimitsSection,
    now: ({ quotas }, { i18n }) => i18n.t('settingsLimitsEach', { size: i18n.formatFileSize(quotas.fileBytes) }),
  },
  retention: {
    title: 'dataRetentionTitle', icon: domainIcons.retention, editor: RetentionSection,
    now: ({ days }, { i18n }) => i18n.t('settingsSaveAiConversationsDays', { n: i18n.n(days) }, days),
  },
}
