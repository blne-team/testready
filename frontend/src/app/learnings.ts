import type { ItemPage, StudiedLearning } from '@testready/shared'
import { withQuery } from './http'
import { orgRequest } from './organization'

/** A page of the learnings that open for the member, which the library lists and the command menu goes to. */
export const readLearnings = (cursor: string | null, signal: AbortSignal) => orgRequest<ItemPage<StudiedLearning>>(withQuery('/learnings', { cursor }), signal)
