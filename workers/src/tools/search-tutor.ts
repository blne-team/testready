import { z } from 'zod'
import { tutorConversationLimits } from '@testready/shared'
import { sessionDigest } from '../platform/identity'
import { publishedEvidenceReadable, tutorKind } from '../tutor/conversations'

/**
 * Search tutor conversations: about what the learner searched for, in the sign-in they started in, and continued only for
 * `tutorConversationLimits.searchTtlMs`. The tutor searches published questions and the materials the learner can read.
 */
export const searchTutor = tutorKind({
  read: 'ai.explain',
  place: z.strictObject({}),
  columns: async c => ({ session_digest: await sessionDigest(c) }),
  reach: () => 'c.session_digest = ?2',
  readable: user => publishedEvidenceReadable(user),
  ttlMs: tutorConversationLimits.searchTtlMs,
  fields: {},
  // What the conversation is about is what the learner first searched for.
  ask: async (_c, { conversation, request }) =>
    ({ source: { kind: 'search' }, topic: conversation.opening ?? request.question ?? '', searchCatalog: true }),
})
