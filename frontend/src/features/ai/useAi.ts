import equal from 'fast-deep-equal'
import type { AiConfiguration } from '@testready/shared'
import { useKept, useRead } from '@/app/requests/data'
import { HostedRequestError } from '@/app/requests/http'
import { useEditedPart } from '@/app/forms/useEditedPart'
import { aiApi } from './api'

export const useAi = () => useRead(aiApi.read)
export const useAiGroups = () => useRead(aiApi.groups)

/** The configuration as a refusal of a change made too late answers it. */
const currentOf = (error: unknown) => error instanceof HostedRequestError && error.status === 409 ? error.details.current as AiConfiguration | null | undefined : null

/**
 * Sends a change at the revision the page holds, and shows what it answers everywhere. Staff work on parts of one
 * configuration, so a change is refused when any part moved on; one that `touches` a part still as the page showed it is
 * sent again over the rest.
 */
export function useAiChange() {
  const kept = useKept()
  return async (send: (revision: number, signal: AbortSignal) => Promise<AiConfiguration>, signal: AbortSignal, touches?: (ai: AiConfiguration) => unknown) => {
    const keep = (now: AiConfiguration) => {
      kept.put(aiApi.read(), now)
      return now
    }
    const before = kept.get(aiApi.read())!
    try {
      return keep(await send(before.revision, signal))
    } catch (error) {
      const now = currentOf(error)
      if (!now) throw error
      keep(now)
      if (!touches || !equal(touches(now), touches(before))) throw error
      return keep(await send(now.revision, signal))
    } finally {
      // The groups say which model each has.
      void kept.renew()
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
