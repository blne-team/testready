import { computed, ref } from 'vue'
import { useMutation, useQuery, type EntryKey, type PiniaColadaOptions } from '@pinia/colada'
import { secondMs } from '@testready/shared'
import type { TextKey } from '@/i18n/messages'
import { HostedRequestError } from './http'
import { useOrganization } from './organization'
import { useSession } from './session'
import { failureMessage } from './useRequestTask'

/**
 * What an organization's pages read and save, over Pinia Colada: what was read is shown at once wherever it is needed again,
 * read once for all that ask, and changed for all by a save. It lives in memory, and goes when the person leaves the
 * organization or signs out (`useOrganization`).
 */

/** Reads cost requests, so what was read a moment ago is not read again, and nothing is read because a window came forward. */
export const queryDefaults: PiniaColadaOptions = { queryOptions: { staleTime: 30 * secondMs, refetchOnWindowFocus: false, refetchOnReconnect: false } }

const errorOf = (error: unknown) => error instanceof HostedRequestError ? { status: error.status, code: error.code } : null

/** The key of what an organization's pages read, beneath which everything of one organization is. */
export const organizationKey = (organization: string | undefined, key: EntryKey): EntryKey => ['organization', organization ?? '', ...key]

/**
 * What a page of the open organization reads as `key`, in the terms `ReadState` shows: its `value`, or the `message` that
 * says why there is none. What was read before stays while it is read again.
 */
export function useOrganizationQuery<T>(key: EntryKey, read: (signal: AbortSignal) => Promise<T>, fallback: TextKey = 'requestLoadFailed') {
  const [organization, session] = [useOrganization(), useSession()]
  const query = useQuery<T>({
    key: () => organizationKey(organization.current?.organization.id, key),
    enabled: () => !!organization.current,
    async query({ signal }) {
      try {
        return await read(signal)
      } catch (error) {
        session.handleDenied(error)
        throw error
      }
    },
  })
  return {
    value: query.data, busy: query.isLoading,
    message: computed(() => query.error.value ? failureMessage(query.error.value, fallback) : null),
    failure: computed(() => errorOf(query.error.value)),
    retry: () => query.refetch(),
  }
}

/**
 * A save of a page, one at a time: `onSaved` takes what it answered, such as into the cache, and `onRefused` the error, such
 * as for the record as it is now. The `message` says why it failed, until the next save or `clear`.
 */
export function useSave<Vars, Answer>(save: (vars: Vars, signal: AbortSignal) => Promise<Answer>, { onSaved, onRefused, fallback = 'commonSaveError' }: {
  onSaved: (answer: Answer, vars: Vars) => unknown; onRefused?: (error: HostedRequestError) => void; fallback?: TextKey
}) {
  const session = useSession()
  const failed = ref<Error | null>(null)
  const { mutate, isLoading } = useMutation<Answer, Vars>({
    onMutate: () => { failed.value = null },
    mutation: (vars, { signal }) => save(vars, signal),
    onSuccess: onSaved,
    onError(error) {
      session.handleDenied(error)
      failed.value = error
      if (error instanceof HostedRequestError) onRefused?.(error)
    },
  })
  // The library takes no argument where there is none to give, which it cannot tell of any `Vars`.
  const run = mutate as (vars: Vars) => void
  return {
    busy: isLoading, save: (vars: Vars) => { if (!isLoading.value) run(vars) },
    message: computed(() => failed.value ? failureMessage(failed.value, fallback) : null), failure: computed(() => errorOf(failed.value)),
    clear: () => { failed.value = null },
  }
}
