import { hasPermission, speechLimits, speechParts, type AiCapability, type HostedAccount, type Locale } from '@testready/shared'
import { hostedBinary } from '@/app/http'
import type { SpeechClaim } from '@/ui/speechOutput'

/** Whether `account` may have text read aloud: the site configures speech (`capabilities`) and the account may use it. */
export function canReadAloud(account: HostedAccount | null | undefined, capabilities: readonly AiCapability[]) {
  return !!account && capabilities.includes('speech') && hasPermission(account, 'speech.use')
}

/** One request's speech: `text` within `speechLimits.textChars`, said in `locale`. */
const synthesize = (text: string, locale: Locale, signal: AbortSignal) => hostedBinary('/tools/speech', signal, { text, locale })

/**
 * The clips that say `text` in `locale`, as object URLs in order: one per speech part (`speechParts`), so text of any length
 * is said whole. The caller revokes them; none is made when a part fails.
 */
export async function speechClips(text: string, locale: Locale, signal: AbortSignal) {
  const audio = await Promise.all(speechParts(text, speechLimits.textChars).map(part => synthesize(part, locale, signal)))
  return audio.map(clip => URL.createObjectURL(clip))
}

/** A part that could not be played, as `SpeechClaim.play` reports it. */
class SpeechPlayFailed extends Error {}

/**
 * Says `text` in `locale` through `claim`, one speech part after another, each synthesized while the one before it plays.
 * `playing` is called as the first part starts. Resolves once the last part has been said, or when `signal` aborts (as
 * the reader stops); rejects when a part cannot be synthesized or played (`SpeechPlayFailed`). Each clip's object URL is
 * revoked once it has played or is no longer wanted.
 */
export async function speakText(text: string, locale: Locale, claim: SpeechClaim, signal: AbortSignal, playing: () => void) {
  const parts = speechParts(text, speechLimits.textChars)
  const clip = (index: number) => synthesize(parts[index]!, locale, signal).then(audio => {
    const source = URL.createObjectURL(audio)
    if (signal.aborted) URL.revokeObjectURL(source)
    return source
  })
  let next = parts.length ? clip(0) : undefined
  for (let index = 0; next; index++) {
    const source = await next
    if (signal.aborted) return
    // The next part is synthesized while this one plays; a rejection is handled when its turn comes, or ignored after a stop.
    next = index + 1 < parts.length ? clip(index + 1) : undefined
    next?.catch(() => undefined)
    if (index === 0) playing()
    try {
      const said = await new Promise<boolean>(resolve => {
        signal.addEventListener('abort', () => resolve(false), { once: true })
        claim.play(source, 1, { ended: () => resolve(true), failed: () => resolve(false) })
      })
      if (!said && !signal.aborted) throw new SpeechPlayFailed('A part of the text could not be played')
      if (!said) return
    } finally {
      URL.revokeObjectURL(source)
    }
  }
}
