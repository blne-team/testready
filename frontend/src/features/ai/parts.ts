import type { Component } from 'vue'
import type { AiConfiguration } from '@testready/shared'
import { mediaLabels } from '@/app/content/mediaLabels'
import type { TextKey } from '@/i18n/messages'
import type { useI18nStore } from '@/i18n/store'
import { domainIcons } from '@/ui/domainIcons'
import AllowancePart from './allowance/AllowancePart.vue'
import InstructionsPart from './teaching/InstructionsPart.vue'
import KeysPart from './keys/KeysPart.vue'
import MediaPart from './media/MediaPart.vue'
import ModelsPart from './models/ModelsPart.vue'
import SkillsPart from './teaching/SkillsPart.vue'

interface Part {
  title: TextKey
  icon: Component
  /** How it stands now, so that the list says it without being opened. */
  now: (ai: AiConfiguration, i18n: ReturnType<typeof useI18nStore>) => string
  editor: Component
}

/** The parts of an organization's AI in the order the page lists them: what comes first is needed first. */
export const parts = {
  models: {
    title: 'managerAiModels', icon: domainIcons.modelProfile, editor: ModelsPart,
    now: ({ profiles }, i18n) => profiles.length ? i18n.formatList(profiles.map(({ name }) => name), 'conjunction') : i18n.t('aiModelsNone'),
  },
  allowance: {
    title: 'aiAllowance', icon: domainIcons.limit, editor: AllowancePart,
    now({ dailyTokens, profiles }, i18n) {
      const groups = profiles.reduce((sum, profile) => sum + profile.groups, 0)
      return [i18n.t('managerAiAllowanceTokens', { n: i18n.n(dailyTokens) }, dailyTokens), ...groups ? [i18n.t('aiGroupsDiffer', { n: i18n.n(groups) }, groups)] : []].join(' · ')
    },
  },
  media: {
    title: 'workspaceAiMedia', icon: domainIcons.speech, editor: MediaPart,
    now: ({ media }, i18n) => media.length ? i18n.formatList(media.map(({ capability }) => i18n.t(mediaLabels[capability])), 'conjunction') : i18n.t('workspaceAiMediaOff'),
  },
  instructions: {
    title: 'aiSystemPromptLabel', icon: domainIcons.instructions, editor: InstructionsPart,
    now: ({ systemPrompt }, i18n) => systemPrompt.split('\n')[0] || i18n.t('aiSystemPromptNone'),
  },
  skills: {
    title: 'tutorSkillsTitle', icon: domainIcons.tutorSkill, editor: SkillsPart,
    now: ({ skills }, i18n) => skills.length ? i18n.formatList(skills, 'conjunction') : i18n.t('tutorSkillsNoneOn'),
  },
  keys: {
    title: 'workspaceAiKeys', icon: domainIcons.aiKey, editor: KeysPart,
    now: ({ credentials }, i18n) => credentials.length ? i18n.formatList(credentials.map(({ name }) => name), 'conjunction') : i18n.t('workspaceAiNoKeys'),
  },
} as const satisfies Record<string, Part>
export type PartName = keyof typeof parts
