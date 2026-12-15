import type { AgentAccess } from '@testready/shared'
import type { TextKey } from '@/i18n/messages'

/** The name of each level of access a person gives an agent, as Settings, the consent page and the audit log show it. */
export const agentAccessLabels = {
  'learning:read': 'agentAccessRead',
  'learning:author': 'agentAccessAuthor',
} as const satisfies Record<AgentAccess, TextKey>
