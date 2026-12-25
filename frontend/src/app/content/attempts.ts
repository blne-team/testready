import { defineStore } from 'pinia'
import { shallowRef } from 'vue'
import { useRouter } from 'vue-router'
import { hourMs, minuteMs, newId, secondMs, type AttemptCommand, type AttemptSlot, type AttemptStart, type SavedAttempt } from '@testready/shared'
import type { TextKey } from '@/i18n/messages'
import { about } from '../requests/data'
import { HostedRequestError } from '../requests/http'
import { orgRead, orgUrl } from '../access/organization'
import { useRequestTask } from '../requests/useRequestTask'

const progress = about('progress')
/** The learner's attempts, which one engine runs whatever they ask from. */
const path = (id: string) => `/practice/attempts/${encodeURIComponent(id)}`
export const attemptsApi = {
  start: (id: string, start: AttemptStart, signal: AbortSignal) => progress.send<{ attempt: SavedAttempt }>(path(id), signal, 'PUT', start),
  attempt: (id: string, signal: AbortSignal) => orgRead<{ attempt: SavedAttempt }>(path(id), signal),
  change: (id: string, command: AttemptCommand, signal: AbortSignal) => progress.send<{ attempt: SavedAttempt }>(path(id), signal, 'PATCH', command),
  review: (id: string) => progress.list<AttemptSlot>(`${path(id)}/review`),
}

/** A question's image, at one address for everyone who may see it. */
export const questionImageUrl = (image: string) => orgUrl(`/question-images/${encodeURIComponent(image)}`)

/**
 * How a finished attempt went, in words: of every question it asked, or of those answered when some were left. An exam
 * counts what was left as wrong (`all`).
 */
export const scoreOf = ({ answered, correct, questionCount }: Pick<SavedAttempt, 'answered' | 'correct' | 'questionCount'>, all = false): { key: TextKey; named: Record<string, number> } =>
  all || answered === questionCount ? { key: 'savedScore', named: { correct, total: questionCount } } : { key: 'practiceScoreOfAnswered', named: { correct, answered, total: questionCount } }

/** The attempt a start answered, which its page takes over without reading it again. `receivedAt` dates it for an exam's clock. */
export const useStartedAttempt = defineStore('started-attempt', () => {
  const started = shallowRef<{ attempt: SavedAttempt; receivedAt: number }>()
  function take(id: string) {
    const entry = started.value
    started.value = undefined
    return entry?.attempt.id === id ? entry : undefined
  }
  return { started, take }
})

/** Whether a failed request may still have been carried out, so that sending the same again is how to find out. */
export const mayHaveApplied = (error: unknown) => !(error instanceof HostedRequestError) || error.status >= 500 || error.status === 429

/** Starts an attempt and opens it. A start whose answer was lost is sent again under its id, so it never makes two. */
export function useAttemptStart() {
  const router = useRouter()
  const handoff = useStartedAttempt()
  const task = useRequestTask()
  let pending: { key: string; id: string } | undefined

  function start(choice: AttemptStart) {
    return task.run(async signal => {
      const key = JSON.stringify(choice)
      const { id } = pending = pending?.key === key ? pending : { key, id: newId() }
      try {
        const { attempt } = await attemptsApi.start(id, choice, signal)
        if (signal.aborted) return
        handoff.started = { attempt, receivedAt: performance.now() }
        pending = undefined
      } catch (error) {
        if (!mayHaveApplied(error)) pending = undefined
        throw error
      }
      await router.push({ name: 'attempt', params: { attemptId: id } })
    }, 'savedSaveError')
  }

  return { busy: task.busy, message: task.message, failure: task.failure, start }
}

/** A remaining or used time as a clock shows it, rounded up to the whole second: `h:mm:ss`, or `mm:ss` under an hour. */
export function formatExamClock(milliseconds: number, number: (value: number, options?: Intl.NumberFormatOptions) => string) {
  const time = Math.ceil(Math.max(0, milliseconds) / secondMs) * secondMs
  const hours = Math.floor(time / hourMs)
  const minutes = Math.floor((time % hourMs) / minuteMs)
  const seconds = (time % minuteMs) / secondMs
  const pad = (value: number) => number(value, { minimumIntegerDigits: 2, useGrouping: false })
  return `${hours ? `${number(hours)}:` : ''}${pad(minutes)}:${pad(seconds)}`
}
