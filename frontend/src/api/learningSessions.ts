import type {
  LearningSessionInput, LearningSessionList, LearningSessionPage, LearningSessionSources, LearningSessionSummary, LearningSessionTurn, Locale, LessonMediaMoment,
} from '@exameow/shared'
import { hostedRequest } from './hosted'

export type LearningSessionSpace = { kind: 'guided' | 'personal'; id: string }

export interface LearningSessionSubmission extends LearningSessionSources {
  question: string
  previous: number
  submissionId: string
  locale: Locale
  image?: string
  items?: string[]
  media?: LessonMediaMoment
}

const root = (space: LearningSessionSpace) => `/learning${space.kind === 'personal' ? '/personal' : ''}/spaces/${encodeURIComponent(space.id)}/sessions`
const sessionPath = (space: LearningSessionSpace, id: string) => `${root(space)}/${encodeURIComponent(id)}`

export const learningSessions = {
  list(space: LearningSessionSpace, signal: AbortSignal, anchor?: string, after?: string) {
    const query = new URLSearchParams()
    if (anchor) query.set('anchor', anchor)
    if (after) query.set('after', after)
    return hostedRequest<LearningSessionList>(`${root(space)}?${query}`, signal)
  },
  create: (space: LearningSessionSpace, id: string, input: LearningSessionInput, signal: AbortSignal) =>
    hostedRequest<{ session: LearningSessionSummary }>(sessionPath(space, id), signal, 'PUT', input),
  open: (space: LearningSessionSpace, id: string, signal: AbortSignal, before?: number) =>
    hostedRequest<LearningSessionPage>(sessionPath(space, id) + (before === undefined ? '' : `?before=${before}`), signal),
  send: (space: LearningSessionSpace, id: string, input: LearningSessionSubmission, signal: AbortSignal) =>
    hostedRequest<{ turn: LearningSessionTurn }>(sessionPath(space, id) + '/turns', signal, 'POST', input),
  remove: (space: LearningSessionSpace, id: string, signal: AbortSignal) =>
    hostedRequest<void>(sessionPath(space, id), signal, 'DELETE'),
}
