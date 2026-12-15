import { computed, ref, type Ref } from 'vue'
import { useRouter } from 'vue-router'
import { canLearn, newId, type AttemptAction, type AttemptCommand, type ItemResponse, type SavedAttempt } from '@testready/shared'
import { attemptsApi } from '@/app/attempts'
import { HostedRequestError } from '@/app/http'
import { usePracticeHandoff, usePracticeStart } from '@/app/practiceHandoff'
import { useSignedInAccount } from '@/app/signedInAccount'
import { usePagedList } from '@/app/paging'
import { useRequestTask } from '@/app/useRequestTask'
import { practiceApi } from './api'

/**
 * Owns the learner's practice state: catalog sets, a page at a time, attempt history and the open attempt. The set the
 * page asks for (`setSlug`) or the open attempt's set is listed too when the pages loaded so far do not hold it.
 * Commands keep the last confirmed attempt while a request is in flight. A failed answer, move or
 * finish keeps its mutation ID so a retry replays the same command; a 409 replaces the attempt with
 * the server's copy. The page starts over, with none of this state, when the signed-in account or its grants change.
 */
export function usePracticeAttempt(options: { attemptId: Readonly<Ref<string>>; setSlug: Readonly<Ref<string>> }) {
  const router = useRouter()
  const practiceHandoff = usePracticeHandoff()

  const account = useSignedInAccount()
  const canViewPractice = computed(() => canLearn(account.value, 'practice.read'))
  const canSubmitPractice = computed(() => canLearn(account.value, 'practice.write'))
  const canExplain = computed(() => !!account.value.tutorModel && canLearn(account.value, 'ai.practice_explain'))
  const attempt = ref<SavedAttempt | null>(null)
  const loading = ref(true)
  const loadFailed = ref(false)
  const task = useRequestTask()
  const { busy, message: error, run, fail, cancel } = task
  /** The sets on offer, a page at a time, each listed once by its slug. */
  const setList = usePagedList('sets', (from, signal) => practiceApi.sets(from, null, signal), { task, error: 'savedLoadError', idOf: set => set.slug })
  const sets = computed(() => setList.rows.value ?? [])
  const { cursor: setsCursor, more: moreSets } = setList
  /** The learner's attempts, newest first, a page at a time. */
  const historyList = usePagedList('attempts', practiceApi.history, { task, error: 'savedLoadError' })
  const history = computed(() => ({ attempts: historyList.rows.value ?? [], nextCursor: historyList.cursor.value }))
  const more = historyList.more
  const pending = ref<AttemptCommand | null>(null)
  const { start, retrying } = usePracticeStart(task)
  const reviewPosition = ref<number | null>(null)
  const reviews = usePagedList('questions', (cursor, signal) => attemptsApi.review(options.attemptId.value, cursor, signal), {
    task, error: 'savedLoadError', idOf: question => String(question.position),
  })
  const reviewRows = computed(() => reviewPosition.value === null ? [] : reviews.rows.value ?? [])
  const slot = computed(() => reviewPosition.value === null
    ? attempt.value?.currentQuestion
    : reviewRows.value.find(question => question.position === reviewPosition.value))
  const current = computed(() => slot.value?.state === 'available' ? slot.value : null)

  /** Whether the sets and history are loaded; an open attempt keeps them for the practice sidebar. */
  let listed = false

  function clearAttempt() {
    attempt.value = null
    pending.value = null
    reviewPosition.value = null
  }

  /** Lists set `slug` when the pages loaded so far do not hold it, so the page can offer it. */
  async function includeSet(slug: string | undefined, signal: AbortSignal) {
    if (!slug || sets.value.some(set => set.slug === slug)) return
    const { sets: found } = await practiceApi.sets(null, slug, signal)
    if (!signal.aborted) setList.add(found)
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
        const lists = !id || !listed
        const started = practiceHandoff.take(id)?.attempt
        const attemptRequest = id && canViewPractice.value && (!started || refresh) ? attemptsApi.attempt(id, signal) : null
        const [opened, catalog, attempts] = await Promise.all([
          attemptRequest,
          lists && canViewPractice.value ? practiceApi.sets(null, null, signal) : null,
          lists ? practiceApi.history(null, signal) : null,
        ])
        if (signal.aborted) return
        if (attempts) {
          setList.show(catalog ?? { sets: [], nextCursor: null })
          historyList.show(attempts)
          listed = true
        }
        const saved = opened?.attempt ?? started
        if (canViewPractice.value && saved?.mode === 'exam') {
          await router.replace({ name: 'exam-attempt', params: { examId: saved.exam.id, attemptId: saved.id } })
        } else if (canViewPractice.value) {
          attempt.value = saved ?? null
          await includeSet(options.setSlug.value || (saved?.checkpoint ? undefined : saved?.set?.slug), signal)
        }
      } catch (cause) {
        if (!signal.aborted) loadFailed.value = true
        throw cause
      } finally {
        if (!signal.aborted) loading.value = false
      }
    }, 'savedLoadError')
  }

  /** Sends a new command against the confirmed revision, or retries the pending one when called without an action. */
  function change(action?: AttemptAction) {
    const saved = attempt.value
    if (!saved || busy.value || !canSubmitPractice.value) return
    if (action) pending.value = { action, expectedRevision: saved.revision, mutationId: newId() }
    const next = pending.value
    if (!next) return
    return run(async signal => {
      try {
        const result = await attemptsApi.change(saved.id, next, signal)
        if (signal.aborted) return
        attempt.value = result.attempt
        pending.value = null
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
        if (cause.code === 'ai_unavailable' || (cause.status < 500 && cause.status !== 429)) pending.value = null
        throw cause
      }
    }, 'savedSaveError')
  }

  function answer(response: ItemResponse) {
    if (current.value) void change({ type: 'answer', questionId: current.value.question.id, response })
  }

  async function openReview() {
    if (attempt.value?.status !== 'completed' || busy.value) return
    const id = attempt.value.id
    await reviews.load()
    if (attempt.value?.id === id && options.attemptId.value === id && !error.value) {
      reviewPosition.value = reviews.rows.value?.[0]?.position ?? null
    }
  }

  function review(position: number) {
    if (reviewRows.value.some(row => row.position === position)) reviewPosition.value = position
  }

  function retryLoad() {
    void load(true)
  }

  return {
    account, canViewPractice, canSubmitPractice, canExplain, sets, setsCursor, history, attempt, slot, current, busy, loading, loadFailed, error, pending, retrying,
    reviewPosition, load, fail, start, change, answer, openReview, review, reviewRows, reviews, more, moreSets, retryLoad,
  }
}
