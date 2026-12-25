import { useQueryCache } from '@pinia/colada'
import equal from 'fast-deep-equal'
import type { AiConfiguration } from '@testready/shared'
import { HostedRequestError } from '@/app/http'
import { useOrganization } from '@/app/organization'
import { organizationKey, useOrganizationQuery } from '@/app/queries'
import { useEditedPart } from '@/app/useEditedPart'
import { aiApi } from './api'

const key = ['ai']
const groupsKey = ['ai-groups']
export const useAi = () => useOrganizationQuery(key, aiApi.read)
/** The groups with a model of their own, in the order they apply. */
export const useAiGroups = () => useOrganizationQuery(groupsKey, aiApi.groups)

/** The configuration as a refusal of a change made too late answers it. */
const currentOf = (error: unknown) => error instanceof HostedRequestError && error.status === 409 ? error.details.current as AiConfiguration | null | undefined : null

/**
 * Sends a change at the revision the page holds, and shows what it answers everywhere. Staff work on parts of one
 * configuration, so a change is refused when any part moved on; one that `touches` a part still as the page showed it is
 * sent again over the rest.
 */
export function useAiChange() {
  const [cache, organization] = [useQueryCache(), useOrganization()]
  return async (send: (revision: number, signal: AbortSignal) => Promise<AiConfiguration>, signal: AbortSignal, touches?: (ai: AiConfiguration) => unknown) => {
    const id = organization.current?.organization.id
    const keep = (now: AiConfiguration) => {
      cache.setQueryData(organizationKey(id, key), now)
      return now
    }
    const before = cache.getQueryData<AiConfiguration>(organizationKey(id, key))!
    try {
      return keep(await send(before.revision, signal))
    } catch (error) {
      const now = currentOf(error)
      if (!now) throw error
      keep(now)
      if (!touches || !equal(touches(now), touches(before))) throw error
      return keep(await send(now.revision, signal))
    } finally {
      void cache.invalidateQueries({ key: organizationKey(id, groupsKey) })
    }
  }
}

/** A part of the configuration as its editor works on it: `part` finds it, null once it is gone. */
export function useAiPart<Part extends object>(ai: () => AiConfiguration, part: (ai: AiConfiguration) => Part | null, send: (value: Part, revision: number, signal: AbortSignal) => Promise<AiConfiguration>) {
  const change = useAiChange()
  let last = part(ai())!
  return useEditedPart(() => last = part(ai()) ?? last, {
    save: (value, _saved, signal) => change((revision, abort) => send(value, revision, abort), signal, part),
    part: now => part(now) ?? last,
    current: refusal => {
      const now = currentOf(refusal)
      return now && part(now)
    },
  })
}
