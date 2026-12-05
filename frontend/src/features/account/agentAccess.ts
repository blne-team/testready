import type { AgentAccess } from '@testready/shared'
import type { MessageKey } from '@/i18n/messages'

export const agentAccessLabels = {
  'learning:read': 'agentAccessRead',
  'learning:author': 'agentAccessAuthor',
} as const satisfies Record<AgentAccess, MessageKey>
