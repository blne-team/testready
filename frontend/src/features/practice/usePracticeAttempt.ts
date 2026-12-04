import { computed, onUnmounted, ref, watch, type Ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import {
  canLearn, hasPermission, type AttemptAction, type AttemptCommand, type AttemptPage, type CatalogSet, type PracticeExportPage, type SavedAttempt,
} from '@testready/shared'
import type { TutorRequest } from '@/tutor/useTutorConversation'
import { auth, HostedRequestError, type HostedAccount } from '@/app/http'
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
  const route = useRoute()
  const router = useRouter()
  const i18n = useI18nStore()
  const hostedSession = useHostedSession()

  const account = ref<HostedAccount | null>(null)
  const canViewPractice = computed(() => account.value && canLearn(account.value, 'practice.read'))
  const canSubmitPractice = computed(() => account.value && canLearn(account.value, 'practice.write'))
  const canExplain = computed(() => account.value && canLearn(account.value, 'ai.practice_explain'))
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

  function clearPrivateState() {
    account.value = null
    attempt.value = null
    history.value = { attempts: [], nextCursor: null }
    sets.value = []
    pending.value = null
    retryStart.value = null
    reviewPosition.value = null
  }

  function sameAccount(expected: string, actual: string) {
    if (expected === actual) return true
    hostedSession.clear()
    clearPrivateState()
    error.value = 'savedExpired'
    return false
  }

  function handleError(cause: unknown, defaultMessage: MessageKey) {
    if (cause instanceof HostedRequestError) {
      if (cause.status === 401) {
        hostedSession.clear()
        clearPrivateState()
        loadFailed.value = false
        error.value = 'savedExpired'
        return
      }
      if (cause.status === 403) {
        const { signal } = page
        void hostedSession.refresh().then(actor => {
          if (signal.aborted) return
          if (!actor || !hasPermission(actor, 'practice.view')) {
            clearPrivateState()
            loadFailed.value = false
          }
          account.value = actor
        }).catch(() => {})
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

  async function load(refresh = false) {
    page.abort()
    page = new AbortController()
    const { signal } = page
    const id = options.attemptId.value
    clearPrivateState()
    busy.value = false
    loading.value = true
    loadFailed.value = false
    try {
      const actor = await (refresh ? hostedSession.refresh() : hostedSession.read())
      if (!signal.aborted) account.value = actor
      if (!actor || signal.aborted) return
      const canRead = hasPermission(actor, 'practice.view')
      if (id) {
        if (!canRead) return
        const result = await practiceApi.attempt(id, signal)
        if (!signal.aborted) attempt.value = result.attempt
      } else {
        const [catalog, attempts] = await Promise.all([
          canRead && !options.historyOnly.value ? practiceApi.sets(signal) : null,
          practiceApi.history(signal),
        ])
        if (signal.aborted || !sameAccount(actor.id, attempts.accountId)) return
        sets.value = catalog?.sets ?? []
        history.value = attempts
      }
    } catch (cause) {
      if (signal.aborted) return
      loadFailed.value = true
      handleError(cause, 'savedLoadError')
    } finally {
      if (!signal.aborted) loading.value = false
    }
  }

  watch(account, (session, _previous, onCleanup) => {
    if (!session) return
    const timer = window.setTimeout(() => {
      page.abort()
      page = new AbortController()
      clearPrivateState()
      busy.value = false
      loading.value = false
      error.value = 'savedExpired'
    }, Math.max(0, session.expiresAt - Date.now()))
    onCleanup(() => window.clearTimeout(timer))
  })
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

  function signIn() {
    return perform(async signal => {
      const { url } = await auth.signIn(signal)
      if (signal.aborted) return
      hostedSession.rememberSignInPath(route.fullPath)
      window.location.assign(url)
    }, 'savedSignInFailed')
  }

  function signOut() {
    return perform(async signal => {
      await hostedSession.signOut(signal)
      if (signal.aborted) return
      clearPrivateState()
      await router.replace({ name: 'my-practice' })
    }, 'savedSignOutFailed')
  }

  /** Starts a set, reusing the attempt ID of a failed start so a retry cannot create a second attempt. */
  function start(set: CatalogSet) {
    if (!canSubmitPractice.value) return
    return perform(async signal => {
      const previous = retryStart.value
      const id = previous?.set === set ? previous.id : crypto.randomUUID()
      retryStart.value = { id, set }
      const result = await practiceApi.start(id, set, signal)
      if (signal.aborted) return
      attempt.value = result.attempt
      retryStart.value = null
      await router.push({ name: 'my-practice', params: { id } })
    }, 'savedSaveError')
  }

  /** Sends a new command against the confirmed revision, or retries the pending one when called without an action. */
  function change(action?: AttemptAction) {
    const saved = attempt.value
    if (!saved || busy.value || !canSubmitPractice.value) return
    if (action) pending.value = { action, expectedRevision: saved.revision, mutationId: crypto.randomUUID() }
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

  function exportPractice() {
    return perform(async signal => {
      const userId = account.value?.id
      if (!userId) return
      const attempts = new Map<string, PracticeExportPage['attempts'][number]>()
      let cursor: string | null = null
      do {
        const result = await practiceApi.export(signal, cursor)
        if (signal.aborted || !sameAccount(userId, result.accountId)) return
        for (const row of result.attempts) attempts.set(row.id, row)
        cursor = result.nextCursor
      } while (cursor)
      const data = JSON.stringify({ userId, attempts: [...attempts.values()] }, null, 2)
      const url = URL.createObjectURL(new Blob([data], { type: 'application/json' }))
      const link = document.createElement('a')
      link.href = url
      link.download = 'testready-practice.json'
      link.click()
      window.setTimeout(() => URL.revokeObjectURL(url), 0)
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
    return [saved.id, answered.question.id, i18n.locale] as const
  }

  const tutor = {
    request: (input: TutorRequest) => practiceApi.explain(...tutorQuestion(), input),
    loadHistory: (signal: AbortSignal) => practiceApi.tutorHistory(...tutorQuestion(), signal),
    report: (turnId: string, signal: AbortSignal) => practiceApi.reportTutor(...tutorQuestion(), turnId, signal),
  }

  return {
    account, canViewPractice, canSubmitPractice, canExplain, sets, history, attempt, current, busy, loading, loadFailed, error, pending, retryStart, reviewPosition,
    load, handleError, signIn, signOut, start, change, answer, review, more, exportPractice, retryLoad, tutor,
  }
}
