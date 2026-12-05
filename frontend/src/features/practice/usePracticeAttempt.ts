import { computed, onUnmounted, ref, watch, type Ref } from 'vue'
import { useRouter } from 'vue-router'
import { canLearn, hasPermission, newId, type AttemptAction, type AttemptCommand, type AttemptPage, type CatalogSet, type SavedAttempt } from '@testready/shared'
import type { TutorRequest } from '@/tutor/useTutorConversation'
import { HostedRequestError } from '@/app/http'
import { usePracticeHandoff } from '@/app/practiceHandoff'
import { useHostedSession } from '@/app/session'
import type { MessageKey } from '@/i18n/messages'
import { useI18nStore } from '@/i18n/store'
import { practiceApi } from './api'

/**
 * Owns the learner's practice state: catalog sets, attempt history and the open attempt.
 * Commands keep the last confirmed attempt while a request is in flight. A failed answer, move or
 * finish keeps its mutation ID so a retry replays the same command; a 409 replaces the attempt with
 * the server's copy, and 401/403 or session expiry clear private state.
 */
export function usePracticeAttempt(options: { attemptId: Readonly<Ref<string>>; historyOnly: Readonly<Ref<boolean>> }) {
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
  const busy = ref(false)
  const loading = ref(true)
  const loadFailed = ref(false)
  const error = ref<MessageKey | null>(null)
  const pending = ref<AttemptCommand | null>(null)
  const retryStart = ref<{ id: string; set: CatalogSet } | null>(null)
  const reviewPosition = ref<number | null>(null)
  const current = computed(() => reviewPosition.value === null
    ? attempt.value?.currentQuestion
    : attempt.value?.reviewQuestions?.find(question => question.position === reviewPosition.value))

  let page = new AbortController()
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

  function handleError(cause: unknown, defaultMessage: MessageKey) {
    hostedSession.handleDenied(cause)
    if (cause instanceof HostedRequestError) {
      if (cause.status === 401) {
        clearPrivateState()
        loadFailed.value = false
        error.value = 'savedExpired'
        return
      }
      if (cause.status === 409 && cause.attempt) {
        attempt.value = cause.attempt
        pending.value = null
        error.value = 'savedConflict'
        return
      }
      if (cause.status === 404) {
        attempt.value = null
        pending.value = null
        retryStart.value = null
        reviewPosition.value = null
        error.value = 'savedMissing'
        return
      }
      if (cause.status === 429) {
        error.value = 'savedRateLimited'
        return
      }
      if (cause.code === 'ai_unavailable') {
        pending.value = null
        retryStart.value = null
        error.value = 'workspaceAiUnavailable'
        return
      }
      if (cause.code === 'ai_completion_failed') {
        error.value = 'workspaceAiCompletionFailed'
        return
      }
      if (cause.status < 500) pending.value = null
    }
    error.value = defaultMessage
  }

  /**
   * Loads what the page shows: the open attempt, or the sets and history. The sets and the first page of history also
   * fill the practice sidebar, so an attempt opened directly loads them once as well.
   */
  async function load(refresh = false) {
    page.abort()
    page = new AbortController()
    const { signal } = page
    const id = options.attemptId.value
    clearAttempt()
    busy.value = false
    loading.value = true
    loadFailed.value = false
    try {
      const actor = await (refresh ? hostedSession.refresh() : hostedSession.read())
      if (signal.aborted) return
      if (!actor || actor.id !== listsOwner) clearPrivateState()
      if (!actor) return
      const canRead = hasPermission(actor, 'practice.view')
      const lists = !id || listsOwner !== actor.id
      const started = practiceHandoff.take(id)
      const attemptRequest = id && canRead && (!started || refresh) ? practiceApi.attempt(id, signal) : null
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
      if (canRead) attempt.value = opened?.attempt ?? started ?? null
    } catch (cause) {
      if (signal.aborted) return
      loadFailed.value = true
      handleError(cause, 'savedLoadError')
    } finally {
      if (!signal.aborted) loading.value = false
    }
  }

  watch(() => hostedSession.grantsKey, (key, previous) => {
    if (!previous) return
    clearPrivateState()
    if (!key) error.value = 'savedExpired'
    void load()
  }, { flush: 'sync' })
  watch(() => hostedSession.changeCount, () => { error.value = null; void load() })
  onUnmounted(() => page.abort())

  async function perform(work: (signal: AbortSignal) => Promise<void>, message: MessageKey) {
    if (busy.value) return
    const { signal } = page
    busy.value = true
    error.value = null
    try {
      await work(signal)
    } catch (cause) {
      if (!signal.aborted) handleError(cause, message)
    } finally {
      if (!signal.aborted) busy.value = false
    }
  }

  /** Starts a set, reusing the attempt ID of a failed start so a retry cannot create a second attempt. */
  function start(set: CatalogSet) {
    if (!canSubmitPractice.value) return
    return perform(async signal => {
      const previous = retryStart.value
      const id = previous?.set === set ? previous.id : newId()
      retryStart.value = { id, set }
      await practiceHandoff.start(id, set, signal)
      if (signal.aborted) return
      retryStart.value = null
      await router.push({ name: 'my-practice', params: { id } })
    }, 'savedSaveError')
  }

  /** Sends a new command against the confirmed revision, or retries the pending one when called without an action. */
  function change(action?: AttemptAction) {
    const saved = attempt.value
    if (!saved || busy.value || !canSubmitPractice.value) return
    if (action) pending.value = { action, expectedRevision: saved.revision, mutationId: newId() }
    const command = pending.value
    if (!command) return
    return perform(async signal => {
      const result = await practiceApi.change(saved.id, command, signal)
      if (signal.aborted) return
      attempt.value = result.attempt
      pending.value = null
    }, 'savedSaveError')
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
    return perform(async signal => {
      const result = await practiceApi.attempt(saved.id, signal)
      if (signal.aborted) return
      attempt.value = result.attempt
      reviewPosition.value = position
    }, 'savedLoadError')
  }

  function more() {
    const cursor = history.value.nextCursor
    const userId = account.value?.id
    if (!cursor || !userId) return
    return perform(async signal => {
      const page = await practiceApi.history(signal, cursor)
      if (signal.aborted || !sameAccount(userId, page.accountId)) return
      const seen = new Set(history.value.attempts.map(row => row.id))
      history.value = { attempts: [...history.value.attempts, ...page.attempts.filter(row => !seen.has(row.id))], nextCursor: page.nextCursor }
    }, 'savedLoadError')
  }

  function retryLoad() {
    error.value = null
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
    load, handleError, start, change, answer, review, more, retryLoad, tutor,
  }
}
