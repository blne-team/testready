import type { AccountRole } from '@testready/shared'
import type { TextKey } from '@/i18n/messages'

/** How each account role is named in the interface. */
export const roleLabels = { owner: 'managerOwner', manager: 'managerStaff', learner: 'managerLearner' } as const satisfies Record<AccountRole, TextKey>
