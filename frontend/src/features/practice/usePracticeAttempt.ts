import { computed, ref, watch, type Ref } from 'vue'
import { useRouter } from 'vue-router'
import { canLearn, hasPermission, newId, type AttemptAction, type AttemptCommand, type AttemptPage, type CatalogSet, type PracticeMode, type SavedAttempt } from '@testready/shared'
import type { TutorRequest } from '@/tutor/useTutorConversation'
import { attemptsApi } from '@/app/attempts'
import { HostedRequestError } from '@/app/http'
import { usePracticeHandoff } from '@/app/practiceHandoff'
import { useHostedSession } from '@/app/session'
import { useRequestTask } from '@/app/useRequestTask'
import type { MessageKey } from '@/i18n/messages'
import { useI18nStore } from '@/i18n/store'
import { practiceApi } from './api'

/** How a learner chose to practise a set: a mode, and how many questions a random draw takes (all when absent). */
export interface PracticeChoice { mode: PracticeMode; count?: number }

/**
 * Owns the learner's practice state: catalog sets, attempt history and the open attempt.
 * Commands keep the last confirmed attempt while a request is in flight. A failed answer, move or
 * finish keeps its mutation ID so a retry replays the same command; a 409 replaces the attempt with
 * the server's copy, and an expired session clears private state.
 */
export function usePracticeAttempt(options: { attemptId: Readonly<Ref<string>> }) {
  const router = useRouter()
  const i18n = useI18nStore()
  const hostedSession = useHostedSession()
  const practiceHandoff = usePracticeHandoff()

  const account = computed(() => hostedSession.account ?? null)
  const canViewPractice = computed(() => account.value && canLearn(account.value, 'practice.read'))
  const canSubmitPractice = computed(() => account.value && canLearn(account.value, 'practice.write'))
  const canExplain = computed(() => !!hostedSession.account?.tutorModel && account.value && canLearn(account.value, 'ai.practice_explain'))
  const sets = ref<CatalogSet[]>([])
  const history = ref<Pick<AttemptPage, 'attempts' | 'nextCursor'>>({ attempts: [], nextCursor: null })
  const attempt = ref<SavedAttempt | null>(null)
  const loading = ref(true)
  const loadFailed = ref(false)
  const { busy, message: error, run, fail, cancel } = useRequestTask(denied => {
    if (denied.status !== 401) return
    clearPrivateState()
    loadFailed.value = false
  })
  const pending = ref<AttemptCommand | null>(null)
  const retryStart = ref<{ id: string; set: CatalogSet; choice: PracticeChoice } | null>(null)
  const reviewPosition = ref<number | null>(null)
  const current = computed(() => reviewPosition.value === null
    ? attempt.value?.currentQuestion
    : attempt.value?.reviewQuestions?.find(question => question.position === reviewPosition.value))

  /** The account the sets and history were loaded for; an open attempt keeps them for the practice sidebar. */
  let listsOwner: string | undefined

  function clearAttempt() {
    attempt.value = null
    pending.value = null
    retryStart.value = null
    reviewPosition.value = null
  }

  function clearPrivateState() {
    history.value = { attempts: [], nextCursor: null }
    sets.value = []
    listsOwner = undefined
    clearAttempt()
  }

  function sameAccount(expected: string, actual: string) {
    if (expected === actual) return true
    hostedSession.clear()
    clearPrivateState()
    error.value = 'savedExpired'
    return false
  }

  /** Runs a command on the open attempt: a 409 brings the server's copy of the attempt, and a 404 means it is gone. */
  function command(work: (signal: AbortSignal) => Promise<void>, fallback: MessageKey = 'savedSaveError') {
    return run(async signal => {
      try {
        await work(signal)
      } catch (cause) {
        if (signal.aborted || !(cause instanceof HostedRequestError)) throw cause
        if (cause.status === 409 && cause.attempt) {
          attempt.value = cause.attempt
          pending.value = null
          error.value = 'savedConflict'
          return
        }
        if (cause.status === 404) {
          clearAttempt()
          error.value = 'savedMissing'
          return
        }
        if (cause.code === 'ai_unavailable' || cause.code === 'no_mistakes') retryStart.value = null
        if (cause.code === 'ai_unavailable' || (cause.status < 500 && cause.status !== 429)) pending.value = null
        throw cause
      }
    }, fallback)
  }

  /**
   * Loads what the page shows: the open attempt, or the sets and history. The sets and the first page of history also
   * fill the practice sidebar, so an attempt opened directly loads them once as well. A load replaces any request in
   * flight, since the page has moved on.
   */
  function load(refresh = false) {
    cancel()
    const id = options.attemptId.value
    clearAttempt()
    loading.value = true
    loadFailed.value = false
    return run(async signal => {
      try {
        const actor = await (refresh ? hostedSession.refresh() : hostedSession.read())
        if (signal.aborted) return
        if (!actor || actor.id !== listsOwner) clearPrivateState()
        if (!actor) return
        const canRead = hasPermission(actor, 'practice.view')
        const lists = !id || listsOwner !== actor.id
        const started = practiceHandoff.take(id)?.attempt
        const attemptRequest = id && canRead && (!started || refresh) ? attemptsApi.attempt(id, signal) : null
        const [opened, catalog, attempts] = await Promise.all([
          attemptRequest,
          lists && canRead ? practiceApi.sets(signal) : null,
          lists ? practiceApi.history(signal) : null,
        ])
        if (signal.aborted) return
        if (attempts) {
          if (!sameAccount(actor.id, attempts.accountId)) return
          sets.value = catalog?.sets ?? []
          history.value = attempts
          listsOwner = actor.id
        }
        const saved = opened?.attempt ?? started
        if (canRead && saved?.mode === 'exam') {
          await router.replace({ name: 'exam-attempt', params: { examId: saved.exam.id, attemptId: saved.id } })
        } else if (canRead) {
          attempt.value = saved ?? null
        }
      } catch (cause) {
        if (!signal.aborted) loadFailed.value = true
        throw cause
      } finally {
        if (!signal.aborted) loading.value = false
      }
    }, 'savedLoadError')
  }

  watch(() => hostedSession.grantsKey, (key, previous) => {
    if (!previous) return
    clearPrivateState()
    void load()
    // After `load` starts, which clears the previous message.
    if (!key) error.value = 'savedExpired'
  }, { flush: 'sync' })
  watch(() => hostedSession.changeCount, () => void load())

  /**
   * Starts a set in the chosen mode, reusing the attempt ID of a failed start of the same choice so a retry cannot create a
   * second attempt.
   */
  function start(set: CatalogSet, choice: PracticeChoice) {
    if (!canSubmitPractice.value) return
    return command(async signal => {
      const previous = retryStart.value
      const same = previous?.set === set && previous.choice.mode === choice.mode && previous.choice.count === choice.count
      const id = same ? previous.id : newId()
      retryStart.value = { id, set, choice }
      await practiceHandoff.start(id, { slug: set.slug, version: set.version, ...choice }, signal)
      if (signal.aborted) return
      retryStart.value = null
      await router.push({ name: 'my-practice', params: { id } })
    })
  }

  /** Sends a new command against the confirmed revision, or retries the pending one when called without an action. */
  function change(action?: AttemptAction) {
    const saved = attempt.value
    if (!saved || busy.value || !canSubmitPractice.value) return
    if (action) pending.value = { action, expectedRevision: saved.revision, mutationId: newId() }
    const next = pending.value
    if (!next) return
    return command(async signal => {
      const result = await attemptsApi.change(saved.id, next, signal)
      if (signal.aborted) return
      attempt.value = result.attempt
      pending.value = null
    })
  }

  function answer(option: string | null) {
    if (option && current.value) void change({ type: 'answer', questionId: current.value.question.id, option })
  }

  function review(position: number) {
    const saved = attempt.value
    if (saved?.status !== 'completed' || busy.value || reviewPosition.value === position) return
    if (saved.reviewQuestions) {
      reviewPosition.value = position
      return
    }
    return command(async signal => {
      const result = await attemptsApi.attempt(saved.id, signal)
      if (signal.aborted) return
      attempt.value = result.attempt
      reviewPosition.value = position
    }, 'savedLoadError')
  }

  function more() {
    const cursor = history.value.nextCursor
    const userId = account.value?.id
    if (!cursor || !userId) return
    return run(async signal => {
      const page = await practiceApi.history(signal, cursor)
      if (signal.aborted || !sameAccount(userId, page.accountId)) return
      const seen = new Set(history.value.attempts.map(row => row.id))
      history.value = { attempts: [...history.value.attempts, ...page.attempts.filter(row => !seen.has(row.id))], nextCursor: page.nextCursor }
    }, 'savedLoadError')
  }

  function retryLoad() {
    void load(true)
  }

  function tutorQuestion() {
    const saved = attempt.value
    const answered = current.value
    if (!saved || !answered?.feedback) throw new Error('No submitted question')
    return [saved.id, answered.question.id] as const
  }

  const tutor = {
    request: (input: TutorRequest) => practiceApi.explain(...tutorQuestion(), i18n.locale, input),
    loadHistory: (signal: AbortSignal) => practiceApi.tutorHistory(...tutorQuestion(), signal),
    report: (turnId: string, signal: AbortSignal) => practiceApi.reportTutor(...tutorQuestion(), turnId, signal),
  }

  return {
    account, canViewPractice, canSubmitPractice, canExplain, sets, history, attempt, current, busy, loading, loadFailed, error, pending, retryStart, reviewPosition,
    load, fail, start, change, answer, review, more, retryLoad, tutor,
  }
}
